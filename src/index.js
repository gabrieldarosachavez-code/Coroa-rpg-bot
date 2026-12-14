require('dotenv').config();

const { randomUUID } = require('node:crypto');
const http = require('node:http');
const { lookup } = require('node:dns/promises');
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, EmbedBuilder,
  Events, REST, Routes
} = require('discord.js');
const { commands } = require('./commands');
const { pool, initDatabase, getPlayer, shopItems } = require('./db');

const client = new Client({ intents: [] });

// Diagnóstico detalhado da conexão com o Discord Gateway.
client.on(Events.Error, error => console.error('Erro do cliente Discord:', error));
// Eventos de debug desativados para não registrar dados sensíveis do Gateway.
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
            .setDescription('**/perfil** — veja seu personagem.\n**/saldo** — consulte suas moedas.\n**/trabalhar profissão** — participe de um minigame e receba moedas.\n**/loja** — veja os itens à venda.\n**/comprar item** — compre equipamentos e suprimentos.\n**/inventario** — confira seus pertences.\n**/equipar item** — equipe arma ou armadura.\n**/reparar slot** — conserte o equipamento usado.')],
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


      if (interaction.commandName === 'loja') {
        const embed = new EmbedBuilder().setColor(0xC99A35).setTitle('🏪 Mercado do Reino')
          .setDescription(shopItems.map(item => {
            const stats = item.slot === 'arma' ? `⚔️ Ataque +${item.attack_bonus} • Durabilidade ${item.max_durability}`
              : item.slot === 'armadura' ? `🛡️ Defesa +${item.defense_bonus} • Durabilidade ${item.max_durability}`
              : item.category === 'consumivel' ? '🧪 Consumível' : '🧰 Ferramenta';
            return `**${item.name}** — ${item.price} moedas\n${item.description}\n${stats}`;
          }).join('\n\n'))
          .setFooter({ text: 'Use /comprar para adquirir um item.' });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (interaction.commandName === 'inventario') {
        const result = await pool.query(`
          SELECT i.name, i.category, i.slot, inv.quantity, inv.durability, i.max_durability,
                 CASE WHEN e.item_id IS NULL THEN false ELSE true END AS equipped,
                 i.attack_bonus, i.defense_bonus
          FROM inventory inv
          JOIN items i ON i.id = inv.item_id
          LEFT JOIN equipment e ON e.user_id = inv.user_id AND e.item_id = inv.item_id
          WHERE inv.user_id = $1
          ORDER BY i.category, i.name
        `, [interaction.user.id]);
        if (!result.rowCount) {
          return interaction.reply({ content: '🎒 Seu inventário está vazio. Visite /loja para comprar seus primeiros itens.', ephemeral: true });
        }
        const lines = result.rows.map(item => {
          const condition = item.max_durability ? ` • Durabilidade: ${item.durability}/${item.max_durability}` : '';
          const status = item.equipped ? ' • **EQUIPADO**' : '';
          const stats = item.slot === 'arma' ? ` • Ataque +${item.attack_bonus}`
            : item.slot === 'armadura' ? ` • Defesa +${item.defense_bonus}` : '';
          return `• **${item.name}** x${item.quantity}${condition}${stats}${status}`;
        });
        return interaction.reply({ embeds: [new EmbedBuilder().setColor(0xC99A35).setTitle('🎒 Inventário').setDescription(lines.join('\n'))], ephemeral: true });
      }

      if (interaction.commandName === 'comprar') {
        const itemId = interaction.options.getString('item');
        const item = shopItems.find(entry => entry.id === itemId);
        if (!item) return interaction.reply({ content: 'Esse item não está disponível na loja.', ephemeral: true });
        const connection = await pool.connect();
        let outcome;
        try {
          await connection.query('BEGIN');
          const wallet = await connection.query('SELECT balance FROM players WHERE user_id = $1 FOR UPDATE', [interaction.user.id]);
          if (!wallet.rowCount || Number(wallet.rows[0].balance) < item.price) {
            await connection.query('ROLLBACK');
            return interaction.reply({ content: `Você precisa de **${item.price} moedas** para comprar ${item.name}.`, ephemeral: true });
          }
          const existing = await connection.query('SELECT quantity FROM inventory WHERE user_id = $1 AND item_id = $2 FOR UPDATE', [interaction.user.id, itemId]);
          if (item.slot && existing.rowCount) {
            await connection.query('ROLLBACK');
            return interaction.reply({ content: `Você já possui **${item.name}**. Equipe ou repare o seu antes de comprar outro.`, ephemeral: true });
          }
          await connection.query('UPDATE players SET balance = balance - $1 WHERE user_id = $2', [item.price, interaction.user.id]);
          await connection.query(`
            INSERT INTO inventory (user_id, item_id, quantity, durability)
            VALUES ($1, $2, 1, $3)
            ON CONFLICT (user_id, item_id) DO UPDATE SET quantity = inventory.quantity + 1
          `, [interaction.user.id, itemId, item.max_durability]);
          const updated = await connection.query('SELECT balance FROM players WHERE user_id = $1', [interaction.user.id]);
          await connection.query('COMMIT');
          outcome = { balance: updated.rows[0].balance };
        } catch (error) {
          await connection.query('ROLLBACK').catch(() => {});
          throw error;
        } finally {
          connection.release();
        }
        return interaction.reply({ content: `🛍️ Você comprou **${item.name}** por ${item.price} moedas. Saldo restante: **${outcome.balance} moedas**.\nConfira com /inventario.`, ephemeral: true });
      }

      if (interaction.commandName === 'equipar') {
        const itemId = interaction.options.getString('item');
        const result = await pool.query(`
          SELECT i.name, i.slot, inv.durability
          FROM inventory inv JOIN items i ON i.id = inv.item_id
          WHERE inv.user_id = $1 AND inv.item_id = $2
        `, [interaction.user.id, itemId]);
        if (!result.rowCount) return interaction.reply({ content: 'Você não possui esse item. Confira /loja e /inventario.', ephemeral: true });
        const item = result.rows[0];
        if (!item.slot) return interaction.reply({ content: 'Esse item não pode ser equipado.', ephemeral: true });
        if (item.durability !== null && Number(item.durability) <= 0) {
          return interaction.reply({ content: 'Esse equipamento está quebrado. Use /reparar antes de equipá-lo.', ephemeral: true });
        }
        await pool.query(`
          INSERT INTO equipment (user_id, slot, item_id) VALUES ($1, $2, $3)
          ON CONFLICT (user_id, slot) DO UPDATE SET item_id = EXCLUDED.item_id
        `, [interaction.user.id, item.slot, itemId]);
        return interaction.reply({ content: `✅ **${item.name}** equipado no espaço de ${item.slot}.\nUse /inventario para conferir seus equipamentos.`, ephemeral: true });
      }

      if (interaction.commandName === 'reparar') {
        const slot = interaction.options.getString('slot');
        const connection = await pool.connect();
        let repair;
        try {
          await connection.query('BEGIN');
          const equipped = await connection.query(`
            SELECT i.id, i.name, i.max_durability, i.repair_cost_per_point, inv.durability
            FROM equipment e
            JOIN items i ON i.id = e.item_id
            JOIN inventory inv ON inv.user_id = e.user_id AND inv.item_id = e.item_id
            WHERE e.user_id = $1 AND e.slot = $2
            FOR UPDATE OF inv
          `, [interaction.user.id, slot]);
          if (!equipped.rowCount) {
            await connection.query('ROLLBACK');
            return interaction.reply({ content: `Você não tem equipamento no espaço **${slot}**.`, ephemeral: true });
          }
          const item = equipped.rows[0];
          const missing = Number(item.max_durability) - Number(item.durability);
          if (missing <= 0) {
            await connection.query('ROLLBACK');
            return interaction.reply({ content: `**${item.name}** já está em perfeito estado.`, ephemeral: true });
          }
          const cost = missing * Number(item.repair_cost_per_point);
          const wallet = await connection.query('SELECT balance FROM players WHERE user_id = $1 FOR UPDATE', [interaction.user.id]);
          if (Number(wallet.rows[0].balance) < cost) {
            await connection.query('ROLLBACK');
            return interaction.reply({ content: `O reparo custa **${cost} moedas**, mas você tem apenas **${wallet.rows[0].balance}**.`, ephemeral: true });
          }
          await connection.query('UPDATE players SET balance = balance - $1 WHERE user_id = $2', [cost, interaction.user.id]);
          await connection.query('UPDATE inventory SET durability = $1 WHERE user_id = $2 AND item_id = $3', [item.max_durability, interaction.user.id, item.id]);
          await connection.query('COMMIT');
          repair = { name: item.name, cost, durability: item.max_durability };
        } catch (error) {
          await connection.query('ROLLBACK').catch(() => {});
          throw error;
        } finally {
          connection.release();
        }
        return interaction.reply({ content: `🔧 **${repair.name}** foi reparado por **${repair.cost} moedas**. Durabilidade: **${repair.durability}/${repair.durability}**.`, ephemeral: true });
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

async function testGatewayWebSocket() {
  const WebSocket = require('ws');
  const url = 'wss://gateway.discord.gg/?v=10&encoding=json';
  console.log('Testando handshake WebSocket com o Discord Gateway...');
  return new Promise(resolve => {
    let settled = false;
    let socket;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (socket && socket.readyState !== WebSocket.CLOSED) socket.close();
      resolve(result);
    };
    const timeout = setTimeout(() => {
      console.error('Teste WebSocket: tempo limite de 12 segundos excedido.');
      finish(false);
    }, 12000);
    try {
      socket = new WebSocket(url, { handshakeTimeout: 10000 });
      socket.on('open', () => console.log('Teste WebSocket: handshake TLS/WebSocket concluído.'));
      socket.on('message', data => {
        try {
          const packet = JSON.parse(data.toString());
          if (packet.op === 10) {
            console.log('Teste WebSocket: Discord enviou HELLO; conexão de rede com o Gateway confirmada.');
            clearTimeout(timeout);
            finish(true);
          }
        } catch (error) {
          console.error('Teste WebSocket: resposta inválida do Gateway:', error.message);
        }
      });
      socket.on('error', error => {
        console.error('Teste WebSocket: falha de conexão:', error.code || error.message);
        clearTimeout(timeout);
        finish(false);
      });
      socket.on('close', (code, reason) => {
        if (!settled) {
          console.error('Teste WebSocket: conexão fechada antes do HELLO:', code, reason.toString());
          clearTimeout(timeout);
          finish(false);
        }
      });
    } catch (error) {
      console.error('Teste WebSocket: não foi possível iniciar:', error.message);
      clearTimeout(timeout);
      finish(false);
    }
  });
}

async function start() {
  for (const key of ['DISCORD_TOKEN', 'CLIENT_ID', 'DATABASE_URL']) {
    if (!process.env[key]) throw new Error(`Variável obrigatória ausente: ${key}`);
  }
  const port = Number(process.env.PORT || 3000);
  healthServer.listen(port, '0.0.0.0', () => console.log(`Health server ativo na porta ${port}.`));
  console.log('Inicializando banco de dados...');
  await initDatabase();
  console.log('Banco de dados inicializado com sucesso.');
  console.log('Diagnosticando acesso ao Discord...');
  try {
    const addresses = await lookup('gateway.discord.gg', { all: true });
    console.log('DNS do Gateway resolvido:', addresses.map(item => item.address).join(', '));
  } catch (error) {
    console.error('Falha no DNS do Gateway:', error.code || error.message);
  }

  try {
    const response = await fetch('https://discord.com/api/v10/gateway/bot', {
      headers: { Authorization: `Bot ${process.env.DISCORD_TOKEN}` },
      signal: AbortSignal.timeout(12000)
    });
    console.log(`Teste HTTPS/API Discord: HTTP ${response.status}`);
    if (response.ok) {
      const gatewayInfo = await response.json();
      console.log('API do Discord autenticou o bot; endpoint Gateway:', gatewayInfo.url);
      console.log('Sessões de identificação restantes:', gatewayInfo.session_start_limit?.remaining ?? 'não informado');
    } else {
      console.error('Discord recusou a autenticação/API do bot:', await response.text());
    }
  } catch (error) {
    console.error('Falha no teste HTTPS/API do Discord:', error.name, error.code || error.message);
  }

  await testGatewayWebSocket();

  console.log('Iniciando conexão persistente com o Discord Gateway...');
  client.login(process.env.DISCORD_TOKEN)
    .then(() => console.log('Autenticação inicial do Gateway aceita; aguardando ClientReady.'))
    .catch(error => console.error('Falha no login do Discord; o processo permanecerá ativo para diagnóstico:', error));

  console.log('Registrando comandos no Discord independentemente do Gateway...');
  try {
    await registerCommands();
    console.log('Registro de comandos concluído.');
  } catch (error) {
    console.error('Falha ao registrar comandos no Discord:', error);
  }
}

start().catch(error => {
  console.error('Falha ao iniciar o Coroa:', error);
  process.exit(1);
});
