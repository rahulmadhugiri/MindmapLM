"use client";

import { initializeApp, getApps, getApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { getAuth } from "firebase/auth";
// If you want Analytics later, import it lazily inside a browser check.

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FB_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FB_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FB_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FB_APP_ID,
  // optional: storageBucket, messagingSenderId, measurementId...
};

// Avoid “[DEFAULT] already exists” during hot reload
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);

// OPTIONAL (only on the client, not during SSR):
// if (typeof window !== "undefined") {
//   import("firebase/analytics").then(({ getAnalytics }) => getAnalytics(app));
// }
