// Firebase settings for the live game (Firebase console > Project settings > Your apps).
// Only fill in the values below; keep this file's export lines as they are.
//
// The game only uses the Realtime Database, which does not need the apiKey from the
// Firebase snippet, so it is deliberately left out. Access is controlled by the rules in
// database.rules.json.
//
// If databaseURL is empty the game runs in "this device only" mode: games are saved in the
// browser and you can pass the device between players.
export const firebaseConfig = {
  authDomain: 'tessera-scrabble.firebaseapp.com',
  databaseURL: 'https://tessera-scrabble-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'tessera-scrabble',
  appId: '1:639220769562:web:4ba3a405e6b42a72db42a3',
};

// SHA-256 of "tessera:" + PIN. The default PIN is 5555.
// To change it, run in a browser console:
//   crypto.subtle.digest('SHA-256', new TextEncoder().encode('tessera:1234'))
//     .then(b => console.log([...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')))
export const PIN_HASH = '9bccbeb677fd40bf21c70bc1a343c6303cee0ac596db47f7d93b121b4d864955';

// Top level key in the database. Change it to start with a clean slate.
export const DB_ROOT = 'tessera';
