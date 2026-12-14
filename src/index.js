require('dotenv').config();

const { randomUUID } = require('node:crypto');
const http = require('node:http');
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, EmbedBuilder,
  Events, REST, Routes
} = require('discord.js');
const { commands } = require('./commands');
const { pool, initDatabase, getPlayer } = require('./db');

const client = new Client({ intents: [] });

// Diagnóstico detalhado da conexão com o Discord Gateway.
client.on(Events.Error, error => console.error('Erro do cliente Discord:', error));
client.on('shardError', (error, shardId) => console.error(`Erro no Gateway (shard ${shardId}):`, error));
client.on('shardDisconnect', (closeEvent, shardId) => console.error(`Gateway desconectado (shard ${shardId}):`, closeEvent.code, closeEvent.reason));
client.on('shardReconnecting', shardId => console.log(`Reconectando ao Gateway (shard ${shardId})...`));
client.on('shardReady', shardId => console.log(`Gateway pronto (shard ${shardId}).`));
client.on('shardResume', (replayed, shardId) => console.log(`Gateway retomado (shard ${shardId}); eventos recuperados: ${replayed}.`));
const cooldownMs = 60 * 60 * 1000;
const sessionLifetimeMinutes = 10;

// Render Free exige uma porta HTTP. O endpoint também serve para diagnóstico.
const healthServer = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ status: 'ok', bot: client.isReady() ? 'online' : 'starting' }));
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Coroa RPG Bot está funcionando.');
});

const jobs = {
  ferreiro: { title: 'Ferreiro', task: 'Um viajante precisa consertar uma espada. Qual ferramenta você usa?', choices: ['Martelo', 'Vara de pescar', 'Enxada'], answer: 0, reward: 35 },
  pescador: { title: 'Pescador', task: 'Os peixes estão perto da superfície. O que você prepara?', choices: ['Picareta', 'Vara de pescar', 'Martelo'], answer: 1, reward: 30 },
  agricultor: { title: 'Agricultor', task: 'A terra está pronta para o plantio. Qual ferramenta ajuda?', choices: ['Enxada', 'Espada', 'Rede'], answer: 0, reward: 28 },
  minerador: { title: 'Minerador', task: 'Você encontrou uma veia de minério na rocha. O que usa?', choices: ['Enxada', 'Picareta', 'Arco'], answer: 1, reward: 38 },
  mercador: { title: 'Mercador', task: 'Um cliente quer comparar preços e qualidade. Qual é a melhor atitude?', choices: ['Esconder o preço', 'Negociar com honestidade', 'Recusar atendimento'], answer: 1, reward: 32 }
};

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  const route = process.env.GUILD_ID
    ? Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID)
    : Routes.applicationCommands(process.env.CLIENT_ID);
  await rest.put(route, { body: commands });
  console.log('Comandos do Coroa registrados.');
}

client.once(Events.ClientReady, readyClient => {
  console.log(`Coroa conectado como ${readyClient.user.tag}`);
});

client.on(Events.InteractionCreate, async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const player = await getPlayer(interaction.user);

      if (interaction.commandName === 'ajuda') {
        return interaction.reply({
          embeds: [new EmbedBuilder().setColor(0xC99A35).setTitle('👑 Coroa — Guia do aventureiro')
            .setDescription('**/perfil** — veja seu personagem.\n**/saldo** — consulte suas moedas.\n**/trabalhar profissão** — participe de um minigame e receba moedas.\n\nMais profissões, lojas e equipamentos chegarão nas próximas etapas.')],
          ephemeral: true
        });
      }

      if (interaction.commandName === 'perfil') {
        const embed = new EmbedBuilder().setColor(0xC99A35).setTitle('📜 Ficha do aventureiro')
          .setThumbnail(interaction.user.displayAvatarURL())
          .addFields(
            { name: 'Nome', value: interaction.user.username, inline: true },
            { name: 'Reino', value: player.kingdom, inline: true },
            { name: 'Profissão', value: player.profession, inline: true },
            { name: 'Moedas', value: String(player.balance), inline: true }
          );
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (interaction.commandName === 'saldo') {
        return interaction.reply({ content: `🪙 Você possui **${player.balance} moedas**.`, ephemeral: true });
      }

      if (interaction.commandName === 'trabalhar') {
        const profession = interaction.options.getString('profissao');
        const job = jobs[profession];
        if (!job) {
          return interaction.reply({ content: 'Essa profissão ainda não está disponível.', ephemeral: true });
        }

        if (player.last_work_at && Date.now() - new Date(player.last_work_at).getTime() < cooldownMs) {
          const remaining = cooldownMs - (Date.now() - new Date(player.last_work_at).getTime());
          const minutes = Math.ceil(remaining / 60000);
          return interaction.reply({ content: `Você já trabalhou recentemente. Descanse mais **${minutes} minutos** antes do próximo serviço.`, ephemeral: true });
        }

        const sessionId = randomUUID();
        await pool.query(
          "INSERT INTO work_sessions (session_id, user_id, profession, expires_at) VALUES ($1, $2, $3, NOW() + ($4 * INTERVAL '1 minute'))",
          [sessionId, interaction.user.id, profession, sessionLifetimeMinutes]
        );

        const row = new ActionRowBuilder().addComponents(
          ...job.choices.map((choice, answerIndex) => new ButtonBuilder()
            .setCustomId(`job:${interaction.user.id}:${sessionId}:${answerIndex}`)
            .setLabel(choice).setStyle(ButtonStyle.Secondary))
        );
        return interaction.reply({
          embeds: [new EmbedBuilder().setColor(0xC99A35).setTitle(`🛠️ Serviço de ${job.title}`)
            .setDescription(`${job.task}\n\nEscolha a resposta correta para concluir o serviço.`)
            .setFooter({ text: 'Você tem 10 minutos • Uma tentativa por serviço' })],
          components: [row], ephemeral: true
        });
      }
    }

    if (interaction.isButton() && interaction.customId.startsWith('job:')) {
      const [, ownerId, sessionId, answerText] = interaction.customId.split(':');
      if (interaction.user.id !== ownerId) {
        return interaction.reply({ content: 'Esse serviço pertence a outro aventureiro.', ephemeral: true });
      }

      const answer = Number(answerText);
      if (!Number.isInteger(answer) || answer < 0 || answer > 2) {
        return interaction.reply({ content: 'Resposta inválida. Inicie um novo serviço com /trabalhar.', ephemeral: true });
      }

      const connection = await pool.connect();
      let result;
      try {
        await connection.query('BEGIN');
        const session = await connection.query(
          'UPDATE work_sessions SET used_at = NOW() WHERE session_id = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > NOW() RETURNING profession',
          [sessionId, interaction.user.id]
        );

        if (session.rowCount === 0) {
          await connection.query('ROLLBACK');
          return interaction.reply({ content: 'Esse serviço já foi usado ou expirou. Inicie outro com /trabalhar.', ephemeral: true });
        }

        const profession = session.rows[0].profession;
        const job = jobs[profession];
        const won = answer === job.answer;
        const payout = won ? job.reward : Math.floor(job.reward / 4);
        const payment = await connection.query(
          "UPDATE players SET balance = balance + $1, total_earned = total_earned + $1, last_work_at = NOW(), profession = $2 WHERE user_id = $3 AND (last_work_at IS NULL OR last_work_at <= NOW() - INTERVAL '1 hour') RETURNING balance",
          [payout, job.title, interaction.user.id]
        );

        if (payment.rowCount === 0) {
          await connection.query('COMMIT');
          return interaction.reply({ content: 'Você já concluiu outro trabalho recentemente. Aguarde o fim do intervalo de 1 hora.', ephemeral: true });
        }

        await connection.query('COMMIT');
        result = { won, payout, balance: payment.rows[0].balance };
      } catch (error) {
        await connection.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        connection.release();
      }

      const embed = new EmbedBuilder().setColor(result.won ? 0x2E8B57 : 0xA34A3A)
        .setTitle(result.won ? '✅ Serviço concluído!' : '🪙 Serviço encerrado')
        .setDescription(result.won
          ? `Bom trabalho! Você recebeu **${result.payout} moedas**.\nSaldo atual: **${result.balance} moedas**.`
          : `Não foi a melhor escolha, mas o esforço valeu **${result.payout} moedas**.\nSaldo atual: **${result.balance} moedas**.`);
      return interaction.update({ embeds: [embed], components: [] });
    }
  } catch (error) {
    console.error(error);
    const message = 'Ocorreu um erro ao processar isso. Tente novamente em instantes.';
    if (interaction.deferred || interaction.replied) await interaction.followUp({ content: message, ephemeral: true }).catch(() => {});
    else await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
  }
});

async function start() {
  for (const key of ['DISCORD_TOKEN', 'CLIENT_ID', 'DATABASE_URL']) {
    if (!process.env[key]) throw new Error(`Variável obrigatória ausente: ${key}`);
  }
  const port = Number(process.env.PORT || 3000);
  healthServer.listen(port, '0.0.0.0', () => console.log(`Health server ativo na porta ${port}.`));
  console.log('Inicializando banco de dados...');
  await initDatabase();
  console.log('Banco de dados inicializado com sucesso.');
  console.log('Conectando ao Discord Gateway...');
  try {
    await Promise.race([
      client.login(process.env.DISCORD_TOKEN),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`Tempo limite ao conectar ao Discord Gateway. Estado atual: ${client.ws.status}`)), 45000))
    ]);
    console.log('Login do Coroa enviado ao Discord Gateway.');
  } catch (error) {
    console.error('Falha na conexão com o Discord Gateway:', error);
    throw error;
  }

  console.log('Registrando comandos no Discord...');
  try {
    await Promise.race([
      registerCommands(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Tempo limite ao registrar comandos no Discord (20s).')), 20000))
    ]);
    console.log('Registro de comandos concluído.');
  } catch (error) {
    console.error('Falha ao registrar comandos (o bot continuará online):', error);
  }
}

start().catch(error => {
  console.error('Falha ao iniciar o Coroa:', error);
  process.exit(1);
});
