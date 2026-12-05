import { initializeApp } from "firebase/app";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";

// Configuración web del proyecto Firebase "mitienda" (no es secreta).
const firebaseConfig = {
  apiKey: "AIzaSyCNBpu8CfyY6yhylJR3K8EEzrbwaC6ohPA",
  authDomain: "mitienda-4c153.firebaseapp.com",
  projectId: "mitienda-4c153",
  storageBucket: "mitienda-4c153.firebasestorage.app",
  messagingSenderId: "614053050022",
  appId: "1:614053050022:web:70c3ad4955fe1ac25ea667",
};

// Dirección de la caja del celular (Firebase Hosting). Se confirma al desplegar.
export const WEB_URL = "https://mitienda-4c153.web.app";

export const firebaseApp = initializeApp(firebaseConfig);

// Firestore con caché local persistente: la app funciona sin internet
// y sincroniza cuando vuelve la conexión.
export const db = initializeFirestore(firebaseApp, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
