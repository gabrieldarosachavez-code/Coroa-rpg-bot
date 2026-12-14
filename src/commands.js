const { SlashCommandBuilder } = require('discord.js');

const professions = [
  { name: 'Ferreiro', value: 'ferreiro' },
  { name: 'Pescador', value: 'pescador' },
  { name: 'Agricultor', value: 'agricultor' },
  { name: 'Minerador', value: 'minerador' },
  { name: 'Mercador', value: 'mercador' }
];

const commands = [
  new SlashCommandBuilder().setName('ajuda').setDescription('Veja os comandos do Coroa.'),
  new SlashCommandBuilder().setName('perfil').setDescription('Veja seu perfil e sua profissão.'),
  new SlashCommandBuilder().setName('saldo').setDescription('Consulte suas moedas.'),
  new SlashCommandBuilder()
    .setName('trabalhar')
    .setDescription('Faça um serviço e jogue um minigame para receber moedas.')
    .addStringOption(option => option.setName('profissao').setDescription('Escolha seu ofício.').setRequired(true).addChoices(...professions))
].map(command => command.toJSON());

module.exports = { commands, professions };
