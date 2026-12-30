const crypto = require('crypto');

function createDeck(maxPip = 6) {
  const deck = [];
  for (let i = 0; i <= maxPip; i++) {
    for (let j = i; j <= maxPip; j++) {
      deck.push([i, j]);
    }
  }
  return deck;
}

function shuffle(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function deal(deck, numPlayers, handSize) {
  const hands = [];
  let index = 0;
  for (let p = 0; p < numPlayers; p++) {
    hands[p] = [];
    for (let h = 0; h < handSize; h++) {
      hands[p].push(deck[index++]);
    }
  }
  const boneyard = deck.slice(index);
  return { hands, boneyard };
}

function defaultHandSize(mode) {
  switch (mode) {
    case 'cutthroat':
      return 7;
    case 'draw':
      return 5;
    case 'points':
      return 7;
    default:
      return 7;
  }
}

module.exports = {
  createDeck,
  shuffle,
  deal,
  defaultHandSize,
};
