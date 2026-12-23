import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentSingleTabManager,
  getPersistentCacheIndexManager,
  enablePersistentCacheIndexAutoCreation,
} from "firebase/firestore";

// Configuración web del proyecto Firebase "mitienda" (no es secreta).
export const firebaseConfig = {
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
  // Una sola ventana: el modo de una pestaña es más rápido que el de varias.
  localCache: persistentLocalCache({ tabManager: persistentSingleTabManager({ forceOwnership: true }) }),
});
// Con miles de ventas (historial de Eleventa) las búsquedas locales por día recorrían toda la copia:
// Firestore crea solo los índices locales que hagan falta.
try { const im = getPersistentCacheIndexManager(db); if (im) enablePersistentCacheIndexAutoCreation(im); } catch {}

// Cada equipo (PC o celular) inicia una sesión anónima. Las reglas de Firestore
// solo permiten leer y escribir con sesión iniciada. Requiere activar el proveedor
// "Anónimo" en Firebase Console > Authentication > Sign-in method.
export const auth = getAuth(firebaseApp);
// Si el equipo ya tiene sesión guardada, no necesita internet para arrancar.
export const sesionLista = (async () => {
  await auth.authStateReady();
  if (!auth.currentUser) await signInAnonymously(auth);
})();
