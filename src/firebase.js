// Firebase 핵심 기능과 Firestore 데이터베이스를 가져옵니다.
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, addDoc, getDocs, query, orderBy, limit, doc, setDoc } from 'firebase/firestore';

// ⚠️ 여기에 본인의 Firebase 프로젝트 설정값을 붙여넣으세요! ⚠️
const firebaseConfig = {
    apiKey: "AIzaSyAyA4kYi7FKlEPlbDYAJoTZNR8ykQ8Ubwg",
    authDomain: "jenga-party.firebaseapp.com",
    projectId: "jenga-party",
    storageBucket: "jenga-party.firebasestorage.app",
    messagingSenderId: "988237614604",
    appId: "1:988237614604:web:e95ac0e66e9efe57446829"
};

// Firebase 앱 초기화
const app = initializeApp(firebaseConfig);
// Firestore DB 연결 객체 내보내기
export const db = getFirestore(app);

// 각종 DB 조작 함수 내보내기
export { collection, addDoc, getDocs, query, orderBy, limit, doc, setDoc };