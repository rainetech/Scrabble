// Paste your Firebase web app settings here (Firebase console > Project settings > Your apps).
// These values are not secret: Firebase web config is always visible in the browser.
// Access is controlled by the PIN below and the database rules in database.rules.json.
//
// While databaseURL is empty the game runs in "this device only" mode: games are saved in the
// browser and you can pass the device between players.
export const firebaseConfig = {
  apiKey: '',
  authDomain: '',
  databaseURL: '',
  projectId: '',
  appId: '',
};

// SHA-256 of "tessera:" + PIN. The default PIN is 5555.
// To change it, run in a browser console:
//   crypto.subtle.digest('SHA-256', new TextEncoder().encode('tessera:1234'))
//     .then(b => console.log([...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')))
export const PIN_HASH = '9bccbeb677fd40bf21c70bc1a343c6303cee0ac596db47f7d93b121b4d864955';

// Top level key in the database. Change it to start with a clean slate.
export const DB_ROOT = 'tessera';
