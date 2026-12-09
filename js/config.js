// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyALdkrgR9lay2GvEo4cDXIEZk5WbCdX1zQ",
  authDomain: "tessera-scrabble.firebaseapp.com",
  databaseURL: "https://tessera-scrabble-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "tessera-scrabble",
  storageBucket: "tessera-scrabble.firebasestorage.app",
  messagingSenderId: "639220769562",
  appId: "1:639220769562:web:4ba3a405e6b42a72db42a3"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// SHA-256 of "tessera:" + PIN. The default PIN is 5555.
// To change it, run in a browser console:
//   crypto.subtle.digest('SHA-256', new TextEncoder().encode('tessera:1234'))
//     .then(b => console.log([...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')))
export const PIN_HASH = '9bccbeb677fd40bf21c70bc1a343c6303cee0ac596db47f7d93b121b4d864955';

// Top level key in the database. Change it to start with a clean slate.
export const DB_ROOT = 'tessera';
