const { SlashCommandBuilder } = require('discord.js');

const professions = [
  { name: 'Ferreiro', value: 'ferreiro' },
  { name: 'Pescador', value: 'pescador' },
  { name: 'Agricultor', value: 'agricultor' },
  { name: 'Minerador', value: 'minerador' },
  { name: 'Mercador', value: 'mercador' }
];

const shopChoices = [
  { name: 'Adaga de Ferro — 60 moedas', value: 'adaga_ferrugem' },
  { name: 'Espada de Ferro — 140 moedas', value: 'espada_ferro' },
  { name: 'Machado de Batalha — 180 moedas', value: 'machado_batalha' },
  { name: 'Armadura de Couro — 75 moedas', value: 'armadura_couro' },
  { name: 'Cota de Malha — 170 moedas', value: 'cota_malha' },
  { name: 'Poção de Cura — 35 moedas', value: 'pocao_cura' },
  { name: 'Kit de Reparos — 45 moedas', value: 'kit_reparo' },
  { name: 'Vara de Pesca — 30 moedas', value: 'vara_pesca' }
];

const commands = [
  new SlashCommandBuilder().setName('ajuda').setDescription('Veja os comandos do Coroa.'),
  new SlashCommandBuilder().setName('perfil').setDescription('Veja seu perfil e sua profissão.'),
  new SlashCommandBuilder().setName('saldo').setDescription('Consulte suas moedas.'),
  new SlashCommandBuilder()
    .setName('trabalhar')
    .setDescription('Faça um serviço e jogue um minigame para receber moedas.')
    .addStringOption(option => option.setName('profissao').setDescription('Escolha seu ofício.').setRequired(true).addChoices(...professions)),
  new SlashCommandBuilder().setName('loja').setDescription('Veja os equipamentos e itens à venda.'),
  new SlashCommandBuilder().setName('inventario').setDescription('Veja os itens que você possui.'),
  new SlashCommandBuilder()
    .setName('comprar')
    .setDescription('Compre um item na loja.')
    .addStringOption(option => option.setName('item').setDescription('Escolha o item.').setRequired(true).addChoices(...shopChoices)),
  new SlashCommandBuilder()
    .setName('equipar')
    .setDescription('Equipe uma arma ou armadura que você possui.')
    .addStringOption(option => option.setName('item').setDescription('Escolha o equipamento.').setRequired(true).addChoices(...shopChoices.slice(0, 5))),
  new SlashCommandBuilder()
    .setName('reparar')
    .setDescription('Repare a arma ou armadura equipada.')
    .addStringOption(option => option.setName('slot').setDescription('Qual equipamento deseja reparar?').setRequired(true)
      .addChoices({ name: 'Arma', value: 'arma' }, { name: 'Armadura', value: 'armadura' }))
].map(command => command.toJSON());

module.exports = { commands, professions };
