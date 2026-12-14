import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";

const firebaseConfig = {
  apiKey: "AIzaSyCHCEraIYeCu1-AYOgHmXHyc8z1XFCQFdI",
  authDomain: "yourtube-e07a0.firebaseapp.com",
  projectId: "yourtube-e07a0",
  storageBucket: "yourtube-e07a0.firebasestorage.app",
  messagingSenderId: "469047376843",
  appId: "1:469047376843:web:6f500a38d1c6aae4b5544e",
  measurementId: "G-1FTBZ7133Z",
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();

export { auth, provider };