import * as THREE from 'three';
import * as CANNON from 'cannon';
import { state, GameState, botNames, avatarsList, colors, badWords } from './state.js';
import { initPhysics, stepPhysics, world, createBlockBody, normalMaterial, slipperyMaterial, GROUP_BLOCK, BLOCK_MASS } from './physics.js';
import { initGraphics, renderGraphics, raycaster, mouse, _vec3, dragPlane, mouseHelper, arrowHelper, dropShadowHelper, createInstancedTower, initInstanceData, setInstanceColor, resetInstanceColor, clearTowerGraphics, updateGraphicsMouse, BLOCK_WIDTH, BLOCK_HEIGHT, BLOCK_DEPTH, INITIAL_LAYERS, camera, scene, controls, renderer, instancedMesh, blockDataList, currentDragInstanceId, setCurrentDragId, currentHoverInstanceId, setCurrentHoverId } from './graphics.js';
import { db, collection, addDoc, getDocs, query, orderBy, limit, doc, setDoc } from './firebase.js';
import { io } from 'socket.io-client';

let dragConstraint = null;
let dragBody = null;
let currentDragBlockBody = null;
const dragLocalPoint = new CANNON.Vec3();

let verifyInterval = null;
let botActionTimeout = null;

let socket = null;
let currentRoomId = null;
let lastSyncTime = 0;

let isMatchmaking = false;

window.onload = () => {
    initSystem();
    bindEvents();
};

function initSystem() {
    shuffleAvatar();
    document.getElementById('nickname-input').focus();

    initPhysics();
    initGraphics();

    createTower();
    animate();

    // ⚠️ 아까 1-3에서 복사한 Render 서버 주소로 변경하세요! (끝에 / 없게 주의)
    socket = io('https://jenga-party-server.onrender.com');

    socket.on('connect', () => console.log('✅ 서버 연결 성공!'));

    socket.on('match_update', (data) => {
        const listEl = document.getElementById('waiting-players-list');
        const countEl = document.getElementById('match-count');
        if (listEl) listEl.innerHTML = data.players.map(p => `${p.avatar} ${p.name}`).join('<br>');
        if (countEl) countEl.innerText = `(${data.players.length}/4)`;
    });

    socket.on('match_timer_tick', (data) => {
        const timerEl = document.getElementById('match-timer');
        if (timerEl) timerEl.innerText = data.timeLeft;
    });

    socket.on('match_found', (data) => {
        currentRoomId = data.roomId;
        isMatchmaking = false;
        setupMultiplayer(data.players);
    });

    socket.on('start_with_bots', () => {
        isMatchmaking = false;
        setupBotMatch();
    });

    socket.on('receive_chat', (data) => {
        const sender = state.players.find(p => p.id === data.senderId);
        if (sender) {
            appendChat(sender.name, data.text, sender.color);
        }
    });

    socket.on('receive_emote', (data) => {
        const senderIdx = state.players.findIndex(p => p.id === data.senderId);
        if (senderIdx !== -1) {
            const sender = state.players[senderIdx];
            appendChat(sender.name, data.emoji, sender.color);
            triggerEmoteAnim(senderIdx, data.emoji);
        }
    });

    socket.on('sync_physics', (data) => {
        if (state.currentMode !== 'MULTI' || state.isMyTurn || !currentRoomId) return;
        data.bodies.forEach((bData, i) => {
            if (state.bodies[i]) {
                state.bodies[i].position.set(bData.px, bData.py, bData.pz);
                state.bodies[i].quaternion.set(bData.qx, bData.qy, bData.qz, bData.qw);
                state.bodies[i].velocity.set(0, 0, 0);
                state.bodies[i].angularVelocity.set(0, 0, 0);
            }
        });
    });

    socket.on('sync_game_over', (data) => {
        if (state.currentState === GameState.GAMEOVER) return;
        const loserIndex = state.players.findIndex(p => p.id === data.loserId);
        if (loserIndex !== -1) state.responsiblePlayerIndex = loserIndex;
        triggerGameOver(data.reason, true);
    });

    socket.on('opponent_drag_start', (data) => {
        if (state.currentMode !== 'MULTI' || state.isMyTurn || !currentRoomId) return;
        const targetData = blockDataList.find(d => d.id === data.blockId);
        if (!targetData) return;

        state.currentState = GameState.DRAGGING;
        currentDragBlockBody = targetData.body;
        setCurrentDragId(targetData.id);
        state.activeBlockId = data.blockId;

        targetData.body.material = slipperyMaterial;
        setInstanceColor(targetData.id, 0xff3333);

        const pName = state.players[state.currentPlayerIndex] ? state.players[state.currentPlayerIndex].name : '상대방';
        const msgEl = document.getElementById('phase-message');
        msgEl.innerText = `${pName}님이 블록을 뺍니다!`;
        msgEl.classList.add('visible');
    });

    socket.on('opponent_drop', (data) => {
        if (state.currentMode !== 'MULTI' || state.isMyTurn || !currentDragBlockBody || !currentRoomId) return;

        if (data.blockId === state.activeBlockId) {
            state.currentState = GameState.DROPPING;
            document.getElementById('phase-message').classList.remove('visible');

            if (currentDragInstanceId !== null) {
                blockDataList[currentDragInstanceId].layer = state.currentTopLayer;
            }

            setTimeout(() => {
                if (state.currentState === GameState.GAMEOVER) return;
                state.blocksInTopLayer++;
                if (state.blocksInTopLayer >= 3) {
                    state.currentTopLayer++;
                    state.blocksInTopLayer = 0;
                }
                if (currentDragInstanceId !== null) {
                    resetInstanceColor(currentDragInstanceId);
                    setCurrentDragId(null);
                }
                currentDragBlockBody = null;
                state.activeBlockId = null;

                startVerificationPhase(false);
            }, 1000);
        }
    });

    socket.on('turn_changed', (data) => {
        state.currentPlayerIndex = data.turnIndex;
        startTurn();
    });
}

function bindEvents() {
    document.getElementById('btn-change-avatar').addEventListener('click', shuffleAvatar);
    document.getElementById('btn-login').addEventListener('click', handleLogin);
    document.getElementById('btn-solo-mode').addEventListener('click', startSoloMode);
    document.getElementById('btn-multi-mode').addEventListener('click', startMatchmaking);
    document.getElementById('quit-btn').addEventListener('click', showModeSelect);
    document.getElementById('find-block-btn').addEventListener('click', findLostBlock);

    document.getElementById('drop-btn').addEventListener('click', triggerDropBlock);
    document.getElementById('btn-rotate').addEventListener('click', toggleStackingRotation);
    document.getElementById('btn-depth-up').addEventListener('click', () => adjustStackingDepth(-0.5));
    document.getElementById('btn-depth-down').addEventListener('click', () => adjustStackingDepth(0.5));

    document.getElementById('angle-slider').addEventListener('input', (e) => {
        state.stackingFineAngle = parseFloat(e.target.value);
    });

    document.getElementById('btn-close-info').addEventListener('click', () => document.getElementById('modal-info').style.display = 'none');
    document.getElementById('info-btn').addEventListener('click', () => document.getElementById('modal-info').style.display = 'block');

    document.getElementById('btn-show-leaderboard').addEventListener('click', showLeaderboard);
    document.getElementById('btn-close-leaderboard').addEventListener('click', () => document.getElementById('leaderboard-modal').style.display = 'none');

    document.getElementById('chat-emote-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        document.getElementById('chat-emote-palette').classList.toggle('show');
    });
    document.addEventListener('click', (e) => {
        if (!e.target.closest('#chat-emote-btn')) document.getElementById('chat-emote-palette')?.classList.remove('show');
    });
    document.querySelectorAll('.emote-item').forEach(el => {
        el.addEventListener('click', (e) => sendChatEmote(e.target.dataset.emote, e));
    });
    document.getElementById('chat-input').addEventListener('keypress', handleChatEnter);
    document.getElementById('chat-send').addEventListener('click', sendChat);

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    window.addEventListener('keydown', (e) => {
        if (state.currentState === GameState.DRAGGING && (e.code === 'Escape' || e.code === 'Space')) cancelDrag(false);
    });
}

function shuffleAvatar() {
    state.myAvatar = avatarsList[Math.floor(Math.random() * avatarsList.length)];
    document.getElementById('login-avatar').innerText = state.myAvatar;
}

function isValidNickname(name) {
    if (name.length < 2 || name.length > 8) return { valid: false, msg: "2~8글자로 입력해주세요." };
    for (let word of badWords) {
        if (name.replace(/\s/g, '').includes(word)) return { valid: false, msg: "부적절한 단어가 포함되어 있습니다." };
    }
    return { valid: true, msg: "" };
}

function handleLogin() {
    const input = document.getElementById('nickname-input').value.trim();
    const validation = isValidNickname(input);
    if (!validation.valid) { document.getElementById('login-error').innerText = validation.msg; return; }

    state.myNickname = input;
    document.getElementById('modal-login').style.display = 'none';
    document.getElementById('welcome-msg').innerHTML = `환영합니다, ${state.myNickname} <span class="sub-text">님!</span>`;
    document.getElementById('modal-mode').style.display = 'block';
}

function showModeSelect() {
    state.currentMode = 'SOLO';
    state.currentState = GameState.WAIT_TURN;
    clearTimeout(botActionTimeout);
    clearInterval(verifyInterval);

    document.getElementById('game-over-overlay').classList.remove('visible');
    setTimeout(() => document.getElementById('game-over-overlay').style.display = 'none', 500);
    document.getElementById('leaderboard-modal').style.display = 'none';

    document.getElementById('system-overlay').style.display = 'flex';
    document.getElementById('modal-login').style.display = 'none';
    document.getElementById('modal-match').style.display = 'none';
    document.getElementById('modal-mode').style.display = 'block';

    document.getElementById('multi-ui').style.display = 'none';
    document.getElementById('chat-ui').style.display = 'none';
    document.getElementById('quit-btn').style.display = 'none';
    document.getElementById('find-block-btn').style.display = 'none';
    document.getElementById('top-score-container').style.display = 'none';
    document.getElementById('action-controls').classList.remove('visible');
    document.getElementById('phase-message').classList.remove('visible');

    createTower();
    controls.autoRotate = true;
}

function startSoloMode() {
    state.currentMode = 'SOLO';
    document.getElementById('system-overlay').style.display = 'none';
    document.getElementById('quit-btn').style.display = 'block';
    document.getElementById('find-block-btn').style.display = 'block';
    document.getElementById('top-score-container').style.display = 'block';
    resetGame();
}

function startMatchmaking() {
    if (isMatchmaking) return;
    isMatchmaking = true;

    state.currentMode = 'MULTI';
    state.currentState = GameState.WAIT_TURN;

    if (world && state.bodies.length > 0) {
        createTower();
        controls.autoRotate = true;
    }

    const gameOverOverlay = document.getElementById('game-over-overlay');
    gameOverOverlay.classList.remove('visible');
    gameOverOverlay.style.display = 'none';

    document.getElementById('system-overlay').style.display = 'flex';
    document.getElementById('modal-mode').style.display = 'none';
    document.getElementById('modal-match').style.display = 'block';

    document.getElementById('match-timer').innerText = "15";
    document.getElementById('waiting-players-list').innerHTML = "";
    document.getElementById('match-count').innerText = "(1/4)";

    socket.emit('request_match', {
        name: state.myNickname,
        avatar: state.myAvatar
    });
}

function setupMultiplayer(matchedPlayers) {
    document.getElementById('system-overlay').style.display = 'none';
    document.getElementById('modal-match').style.display = 'none';
    document.getElementById('multi-ui').style.display = 'flex';
    document.getElementById('chat-ui').style.display = 'flex';
    document.getElementById('quit-btn').style.display = 'block';
    document.getElementById('find-block-btn').style.display = 'none';
    document.getElementById('top-score-container').style.display = 'none';
    document.getElementById('chat-messages').innerHTML = '';

    state.players = [];

    matchedPlayers.forEach((p, index) => {
        state.players.push({
            id: p.socketId,
            name: p.name,
            avatar: p.avatar,
            isHuman: p.socketId === socket.id,
            color: colors[index % colors.length]
        });
    });

    state.currentPlayerIndex = 0;
    state.responsiblePlayerIndex = 0;

    renderPlayerUI();
    addChatSystemMsg(`게임이 시작되었습니다! <span class="sub-text">(제한시간 30초)</span>`);

    resetGame();
}

function setupBotMatch() {
    document.getElementById('system-overlay').style.display = 'none';
    document.getElementById('modal-match').style.display = 'none';
    document.getElementById('multi-ui').style.display = 'flex';
    document.getElementById('chat-ui').style.display = 'flex';
    document.getElementById('quit-btn').style.display = 'block';
    document.getElementById('find-block-btn').style.display = 'none';
    document.getElementById('top-score-container').style.display = 'none';
    document.getElementById('chat-messages').innerHTML = '';

    currentRoomId = null;

    state.players = [];
    state.players.push({ id: 'me', name: state.myNickname, isHuman: true, avatar: state.myAvatar, color: '#ff7043' });

    const shuffledNames = botNames.sort(() => 0.5 - Math.random());
    const shuffledAvatars = avatarsList.filter(a => a !== state.myAvatar).sort(() => 0.5 - Math.random());

    for (let i = 0; i < 3; i++) {
        state.players.push({ id: `bot${i}`, name: shuffledNames[i], isHuman: false, avatar: shuffledAvatars[i], color: colors[i] });
    }
    state.players.sort(() => 0.5 - Math.random());

    state.currentPlayerIndex = 0;
    state.responsiblePlayerIndex = 0;

    renderPlayerUI();
    addChatSystemMsg(`앗! 15초 동안 아무도 접속하지 않았습니다.`);
    addChatSystemMsg(`대신 봇 3명이 참가합니다. 게임 시작!`);

    resetGame();
}

function renderPlayerUI() {
    const container = document.getElementById('multi-ui');
    container.innerHTML = '';

    state.players.forEach((p, index) => {
        const isMe = p.isHuman ? "is-me" : "";
        const meTag = p.isHuman ? `<span class="sub-text">(나)</span>` : "";
        container.innerHTML += `
            <div class="player-card ${isMe}" id="player-card-${index}" style="border-left: 5px solid ${p.color};">
                <div class="player-card-header">
                    <div class="avatar" id="avatar-${index}">${p.avatar}</div>
                    <div class="player-info">
                        <span class="player-name" style="color:${p.color}">${p.name} ${meTag}</span>
                        <span class="player-status" id="status-${index}">대기 중</span>
                    </div>
                </div>
                <div class="timer-container">
                    <div class="timer-bar-bg"><div class="timer-bar-fill" id="timer-${index}"></div></div>
                    <div class="timer-text" id="timer-text-${index}">30s</div>
                </div>
            </div>
        `;
    });
}

function updateTimerUI() {
    if (state.currentState === GameState.GAMEOVER || state.currentMode !== 'MULTI') return;
    if (state.currentState === GameState.VERIFYING) return;
    if (document.getElementById('modal-match').style.display === 'block') return;

    const elapsed = (performance.now() - state.turnStartTime) / 1000;
    const remaining = Math.max(0, Math.ceil(state.TURN_LIMIT - elapsed));
    const ratio = remaining / state.TURN_LIMIT;

    const bar = document.getElementById(`timer-${state.currentPlayerIndex}`);
    const text = document.getElementById(`timer-text-${state.currentPlayerIndex}`);

    if (bar && text) {
        bar.style.width = `${ratio * 100}%`;
        text.innerText = `${remaining}s`;

        if (ratio < 0.2) { bar.style.backgroundColor = '#f44336'; text.style.color = '#d32f2f'; }
        else if (ratio < 0.5) { bar.style.backgroundColor = '#ff9800'; text.style.color = '#ef6c00'; }
        else { bar.style.backgroundColor = '#4caf50'; text.style.color = '#424242'; }
    }

    if (remaining === 0 && state.currentState !== GameState.DROPPING && state.currentState !== GameState.VERIFYING) {
        triggerGameOver("시간 초과!");
    }
}

function getMyUserId() {
    let uid = localStorage.getItem('jenga_user_id');
    if (!uid) {
        uid = 'user_' + Math.random().toString(36).substr(2, 9);
        localStorage.setItem('jenga_user_id', uid);
    }
    return uid;
}

async function saveHighScore(newScore) {
    const myUid = getMyUserId();
    const storedBest = parseInt(localStorage.getItem('jenga_best_score')) || 0;

    if (newScore > storedBest) {
        localStorage.setItem('jenga_best_score', newScore);
        try {
            await setDoc(doc(db, "leaderboard", myUid), {
                uid: myUid, nickname: state.myNickname, avatar: state.myAvatar, score: newScore, date: new Date().toISOString()
            });
        } catch (e) { console.error(e); }
    }
}

async function showLeaderboard() {
    const modal = document.getElementById('leaderboard-modal');
    const listContainer = document.getElementById('leaderboard-list');
    const myBestScoreEl = document.getElementById('my-best-score');

    modal.style.display = 'block';
    listContainer.innerHTML = '<div style="text-align: center; color: #888;">데이터를 불러오는 중... ⏳</div>';

    myBestScoreEl.innerText = localStorage.getItem('jenga_best_score') || 0;
    const myUid = getMyUserId();

    try {
        const q = query(collection(db, "leaderboard"), orderBy("score", "desc"), limit(10));
        const querySnapshot = await getDocs(q);

        listContainer.innerHTML = '';
        let rank = 1;

        if (querySnapshot.empty) {
            listContainer.innerHTML = '<div style="text-align: center;">아직 기록이 없습니다!</div>';
            return;
        }

        querySnapshot.forEach((docSnap) => {
            const data = docSnap.data();
            const isMe = data.uid === myUid;
            const styleStr = isMe ? 'font-weight: 900; color: #d32f2f; background: #ffebee; border: 2px solid #ffcdd2;' : 'border-bottom: 1px solid #eee;';
            const meBadge = isMe ? '<span style="font-size:0.7rem; background:#d32f2f; color:white; padding:2px 5px; border-radius:5px; margin-left:5px;">나</span>' : '';

            const html = `
                <div style="display: flex; justify-content: space-between; padding: 8px 5px; align-items: center; border-radius:5px; ${styleStr}">
                    <div>
                        <span style="font-weight:800; color:#555; width:20px; display:inline-block;">${rank}</span>
                        <span style="font-size:1.2rem;">${data.avatar}</span>
                        <span style="font-weight:700; margin-left:5px;">${data.nickname}</span> ${meBadge}
                    </div>
                    <div style="font-weight:800; color:#1e88e5;">${data.score}점</div>
                </div>
            `;
            listContainer.insertAdjacentHTML('beforeend', html);
            rank++;
        });
    } catch (e) {
        listContainer.innerHTML = '<div style="text-align: center; color: red;">데이터를 연결할 수 없습니다.</div>';
    }
}

function sendChatEmote(emoji, event) {
    if (event) event.stopPropagation();
    document.getElementById('chat-emote-palette').classList.remove('show');

    if (state.currentMode === 'MULTI' && currentRoomId !== null) {
        socket.emit('send_emote', { roomId: currentRoomId, senderId: socket.id, emoji: emoji });
    } else {
        appendChat(state.myNickname, emoji, '#ff7043');
        const myIdx = state.players.findIndex(p => p.isHuman);
        if (myIdx !== -1) triggerEmoteAnim(myIdx, emoji);

        if (state.currentMode === 'MULTI' && Math.random() > 0.5) {
            setTimeout(() => {
                const randomBotIdx = Math.floor(Math.random() * 3) + 1;
                const botEmotes = ['😀', '😂', '😡', '😭', '😍', '🥳'];
                triggerEmoteAnim(randomBotIdx, botEmotes[Math.floor(Math.random() * botEmotes.length)]);
            }, 1000);
        }
    }
}

function triggerEmoteAnim(playerIdx, emoji) {
    const avatar = document.getElementById(`avatar-${playerIdx}`);
    if (!avatar) return;
    const rect = avatar.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'floating-emote';
    el.innerText = emoji;
    el.style.left = `${rect.left - 5}px`;
    el.style.top = `${rect.top - 20}px`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1500);
}

function handleChatEnter(e) {
    if (e.key === 'Enter') sendChat();
}

function sendChat() {
    const input = document.getElementById('chat-input');
    const text = input.value.trim();
    if (!text) return;

    let isBadWord = false;
    for (let word of badWords) {
        if (text.replace(/\s/g, '').includes(word)) { isBadWord = true; break; }
    }
    const safeText = isBadWord ? "🤬 (자체 검열)" : text;

    if (state.currentMode === 'MULTI' && currentRoomId !== null) {
        socket.emit('send_chat', { roomId: currentRoomId, senderId: socket.id, text: safeText });
    } else {
        appendChat(state.myNickname, safeText, '#ff7043');

        if (text.includes('봇') || text.includes('ai') || text.includes('안녕') || text.includes('?')) {
            setTimeout(() => {
                const randomBot = state.players[Math.floor(Math.random() * 3) + 1];
                if (randomBot) {
                    const replies = ['불렀어?', '반가워!', '집중해 집중!', '내가 이길거야 🤖', 'ㅋㅋ', '조심해!'];
                    appendChat(randomBot.name, replies[Math.floor(Math.random() * replies.length)], randomBot.color);
                }
            }, 1500);
        }
    }
    input.value = '';
}

function appendChat(name, text, color) {
    const box = document.getElementById('chat-messages');
    box.insertAdjacentHTML('beforeend', `<div class="chat-line"><span class="chat-name" style="color:${color}">${name}</span>: ${text}</div>`);
    box.scrollTop = box.scrollHeight;
}

function addChatSystemMsg(text) {
    const box = document.getElementById('chat-messages');
    box.insertAdjacentHTML('beforeend', `<div class="chat-line sys">${text}</div>`);
    box.scrollTop = box.scrollHeight;
}

function createTower() {
    clearTowerGraphics();

    state.bodies.forEach(b => world.remove(b));
    state.bodies = [];

    state.score = 0;
    state.currentTopLayer = INITIAL_LAYERS;
    state.blocksInTopLayer = 0;
    state.activeBlockId = null;

    const blockColors = [
        0xef5350, 0x42a5f5, 0xffca28, 0x66bb6a, 0xab47bc, 0xffa726
    ];

    createInstancedTower();
    let currentInstanceId = 0;

    for (let layer = 0; layer < INITIAL_LAYERS; layer++) {
        for (let index = 0; index < 3; index++) {
            const even = layer % 2 === 0;
            const x = even ? (index - 1) * BLOCK_WIDTH : 0;
            const y = (layer + 0.5) * BLOCK_HEIGHT + layer * 0.01;
            const z = even ? 0 : (index - 1) * BLOCK_WIDTH;
            const w = even ? BLOCK_WIDTH : BLOCK_DEPTH;
            const d = even ? BLOCK_DEPTH : BLOCK_WIDTH;
            const colorHex = blockColors[(layer + index) % blockColors.length];

            const bodyId = state.bodies.length;
            const body = createBlockBody(w, BLOCK_HEIGHT, d, x, y, z, bodyId);

            initInstanceData(currentInstanceId, w, BLOCK_HEIGHT, d, colorHex, layer, index, body);
            currentInstanceId++;
        }
    }
    state.gameStartTime = performance.now();
}

function onPointerDown(event) {
    if (state.currentState === GameState.GAMEOVER || state.currentState === GameState.VERIFYING || !state.isMyTurn) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    renderer.domElement.setPointerCapture(event.pointerId);
    updateGraphicsMouse(event);

    if (state.currentState === GameState.STACKING) return;

    if (state.currentState === GameState.IDLE && instancedMesh) {
        raycaster.setFromCamera(mouse, camera);
        const intersects = raycaster.intersectObject(instancedMesh);

        if (intersects.length > 0) {
            const hit = intersects[0];
            const instanceId = hit.instanceId;
            const data = blockDataList[instanceId];
            const body = data.body;

            if (state.activeBlockId !== null && state.activeBlockId !== data.id) {
                showFloatText(hit.point, "선택한 블록만 움직일 수 있습니다!", "warn"); return;
            }

            const topLimit = state.currentTopLayer - 1;
            if (data.layer >= topLimit) {
                showFloatText(hit.point, "맨 위층은 뺄 수 없습니다!", "warn"); return;
            }

            state.responsiblePlayerIndex = state.currentPlayerIndex;
            state.currentState = GameState.DRAGGING;
            controls.enabled = false;
            state.bodies.forEach(b => b.wakeUp());

            currentDragBlockBody = body;
            setCurrentDragId(instanceId);
            state.activeBlockId = data.id;

            body.material = slipperyMaterial;
            body.angularDamping = 0.9;

            setInstanceColor(instanceId, 0xff3333);

            dragPlane.position.copy(hit.point);
            dragPlane.quaternion.copy(camera.quaternion);

            dragBody = new CANNON.Body({ mass: 0, collisionFilterGroup: 0, collisionFilterMask: 0 });
            dragBody.addShape(new CANNON.Sphere(0.1));
            dragBody.position.set(hit.point.x, hit.point.y, hit.point.z);
            world.addBody(dragBody);

            body.pointToLocalFrame(new CANNON.Vec3(hit.point.x, hit.point.y, hit.point.z), dragLocalPoint);
            dragConstraint = new CANNON.PointToPointConstraint(body, dragLocalPoint, dragBody, new CANNON.Vec3(0, 0, 0));
            world.addConstraint(dragConstraint);
            document.body.style.cursor = 'grabbing';

            if (state.currentMode === 'MULTI' && currentRoomId !== null) {
                socket.emit('block_drag_start', { roomId: currentRoomId, blockId: state.activeBlockId });
            }
        }
    }
}

function onPointerMove(event) {
    if (!state.isMyTurn) return;

    updateGraphicsMouse(event);
    raycaster.setFromCamera(mouse, camera);

    if (state.currentState === GameState.DRAGGING && dragBody) {
        const hits = raycaster.intersectObject(dragPlane);
        if (hits.length > 0) {
            dragBody.position.copy(hits[0].point);
            dragPlane.lookAt(camera.position);
            mouseHelper.position.copy(hits[0].point);
        }
    } else if (state.currentState === GameState.IDLE && instancedMesh) {
        const hits = raycaster.intersectObject(instancedMesh);

        if (currentHoverInstanceId !== null && (!hits.length || currentHoverInstanceId !== hits[0].instanceId)) {
            resetInstanceColor(currentHoverInstanceId);
            setCurrentHoverId(null);
            document.body.style.cursor = 'default';
        }

        if (hits.length > 0) {
            const hit = hits[0]; const instanceId = hit.instanceId; const data = blockDataList[instanceId];

            const topLimit = state.currentTopLayer - 1;
            const isLocked = (state.activeBlockId !== null && state.activeBlockId !== data.id);

            if (data.layer >= topLimit || isLocked) {
                document.body.style.cursor = 'not-allowed';
            } else {
                document.body.style.cursor = 'grab';
                if (currentHoverInstanceId !== instanceId) {
                    setInstanceColor(instanceId, 0x999999);
                    setCurrentHoverId(instanceId);
                }
            }

            mouseHelper.position.copy(hit.point);
        } else {
            document.body.style.cursor = 'default';
        }
    }
}

function onPointerUp(event) {
    if (state.currentState !== GameState.DRAGGING) return;
    if (event && event.pointerId) renderer.domElement.releasePointerCapture(event.pointerId);

    if (currentDragBlockBody) {
        const b = currentDragBlockBody;
        if (b.position.x * b.position.x + b.position.z * b.position.z > 64) {
            enterStackingMode(b); cleanUpPhysicsDrag();
        } else { cancelDrag(false); }
    } else { cancelDrag(true); }
}

function cleanUpPhysicsDrag() {
    if (dragConstraint) { world.removeConstraint(dragConstraint); dragConstraint = null; }
    if (dragBody) { world.removeBody(dragBody); dragBody = null; }
}

function cancelDrag(fullReset = true) {
    if (currentDragInstanceId !== null) {
        resetInstanceColor(currentDragInstanceId);
        if (currentDragBlockBody) { currentDragBlockBody.material = normalMaterial; currentDragBlockBody.angularDamping = 0.4; }
        setCurrentDragId(null);
    }
    cleanUpPhysicsDrag();
    document.body.style.cursor = 'default';
    if (state.currentState === GameState.DRAGGING) { state.currentState = GameState.IDLE; controls.enabled = true; }
    if (fullReset) state.activeBlockId = null;
}

function adjustStackingDepth(delta) {
    state.stackingDepthOffset += delta;
    if (state.stackingDepthOffset > 3.0) state.stackingDepthOffset = 3.0;
    if (state.stackingDepthOffset < -3.0) state.stackingDepthOffset = -3.0;
}

function toggleStackingRotation() {
    if (state.currentState !== GameState.STACKING || !currentDragBlockBody) return;
    state.isStackingRotated = !state.isStackingRotated;
    currentDragBlockBody.velocity.set(0, 0, 0); currentDragBlockBody.angularVelocity.set(0, 0, 0);
}

function enterStackingMode(body) {
    state.currentState = GameState.STACKING; controls.enabled = true;
    state.stackingDepthOffset = 0; state.stackingFineAngle = 0;
    const angleSlider = document.getElementById('angle-slider');
    if (angleSlider) angleSlider.value = 0;

    body.collisionFilterGroup = 0; body.collisionFilterMask = 0; body.mass = 0; body.type = CANNON.Body.KINEMATIC;
    body.updateMassProperties(); body.velocity.set(0, 0, 0); body.angularVelocity.set(0, 0, 0);
    body.material = normalMaterial; body.angularDamping = 0.4;

    const msgEl = document.getElementById('phase-message');
    if (state.isMyTurn) {
        msgEl.innerText = "위치와 각도를 조절하세요!"; document.getElementById('action-controls').classList.add('visible');
    } else {
        const pName = state.players[state.currentPlayerIndex] ? state.players[state.currentPlayerIndex].name : '봇';
        msgEl.innerText = `${pName}님이 블록을 놓습니다...`;
    }
    msgEl.classList.add('visible');

    if (currentDragInstanceId !== null) setInstanceColor(currentDragInstanceId, 0x00ffff);
    state.isStackingRotated = false; dropShadowHelper.visible = true;
    applyStackingTransform(body, performance.now() / 1000);
}

function applyStackingTransform(body, time) {
    const stackY = (state.currentTopLayer * BLOCK_HEIGHT) + BLOCK_HEIGHT * 3 + 2;
    const offset = Math.sin(time * 2.5) * 4.5;
    const wantZLong = state.isStackingRotated ? !(state.currentTopLayer % 2 === 0) : (state.currentTopLayer % 2 === 0);
    body.quaternion.set(0, 0, 0, 1);
    const shape = body.shapes[0]; const isIntrinsicZLong = (shape.halfExtents.x < shape.halfExtents.z);
    let baseAngle = 0;
    if (wantZLong) { baseAngle = isIntrinsicZLong ? 0 : Math.PI / 2; body.position.set(offset, stackY, state.stackingDepthOffset); }
    else { baseAngle = isIntrinsicZLong ? Math.PI / 2 : 0; body.position.set(state.stackingDepthOffset, stackY, offset); }

    const totalAngleRad = baseAngle + (state.stackingFineAngle * Math.PI / 180);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), totalAngleRad);
    dropShadowHelper.position.set(body.position.x, state.currentTopLayer * BLOCK_HEIGHT + 0.1, body.position.z);

    const intrinsicW = isIntrinsicZLong ? BLOCK_WIDTH : BLOCK_DEPTH; const intrinsicD = isIntrinsicZLong ? BLOCK_DEPTH : BLOCK_WIDTH;
    dropShadowHelper.scale.set(intrinsicW, intrinsicD, 1);
    dropShadowHelper.quaternion.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, totalAngleRad));
}

function triggerDropBlock() { if (state.currentState === GameState.STACKING) dropStackingBlock(); }

function dropStackingBlock() {
    if (!currentDragBlockBody) return;

    state.currentState = GameState.DROPPING;
    document.getElementById('phase-message').classList.remove('visible');
    document.getElementById('action-controls').classList.remove('visible');
    dropShadowHelper.visible = false;

    const body = currentDragBlockBody;

    if (state.currentMode === 'MULTI' && state.isMyTurn && currentRoomId !== null) {
        socket.emit('block_drop', { roomId: currentRoomId, blockId: state.activeBlockId });
    }

    body.collisionFilterGroup = GROUP_BLOCK; body.collisionFilterMask = GROUP_BLOCK; body.mass = BLOCK_MASS;
    body.type = CANNON.Body.DYNAMIC; body.updateMassProperties();

    body.velocity.set(0, -4, 0);
    body.linearDamping = 0.6;
    body.angularDamping = 0.9;
    body.wakeUp();

    if (currentDragInstanceId !== null) blockDataList[currentDragInstanceId].layer = state.currentTopLayer;

    setTimeout(() => {
        if (state.currentState === GameState.GAMEOVER) return;

        body.angularDamping = 0.6;

        state.blocksInTopLayer++;
        if (state.blocksInTopLayer >= 3) { state.currentTopLayer++; state.blocksInTopLayer = 0; }
        if (currentDragInstanceId !== null) { resetInstanceColor(currentDragInstanceId); setCurrentDragId(null); }
        currentDragBlockBody = null; state.activeBlockId = null;

        startVerificationPhase(true);
    }, 1000);
}

function startTurn() {
    if (state.currentState === GameState.GAMEOVER) return;

    const p = state.players[state.currentPlayerIndex];
    state.turnStartTime = performance.now();
    state.isMyTurn = (state.currentMode === 'SOLO' || p.isHuman);

    document.querySelectorAll('.player-card').forEach(el => el.classList.remove('active-turn'));
    if (state.currentMode === 'MULTI') {
        document.getElementById(`player-card-${state.currentPlayerIndex}`).classList.add('active-turn');
        document.querySelectorAll('.player-status').forEach(el => el.innerText = "대기 중");
        document.getElementById(`status-${state.currentPlayerIndex}`).innerText = "플레이 중...";

        const turnMsg = document.getElementById('turn-message');
        turnMsg.innerText = p.isHuman ? "내 차례입니다!" : `${p.name} 차례!`;
        turnMsg.style.color = p.color;
        turnMsg.style.animation = 'none'; void turnMsg.offsetWidth; turnMsg.style.animation = 'flashText 2s ease-out forwards';
    }

    if (state.isMyTurn) {
        state.currentState = GameState.IDLE;
        controls.autoRotate = false;
        const msgEl = document.getElementById('phase-message');
        msgEl.innerText = "블록을 조심스럽게 빼내세요!";
        msgEl.classList.add('visible');

        document.getElementById('find-block-btn').style.display = 'block';

        setTimeout(() => { if (state.currentState !== GameState.GAMEOVER) msgEl.classList.remove('visible'); }, 3000);
    } else {
        state.currentState = GameState.WAIT_TURN;
        controls.autoRotate = true; controls.autoRotateSpeed = 1.0;

        document.getElementById('find-block-btn').style.display = 'none';

        if (currentRoomId === null && state.currentMode === 'MULTI') {
            executeBotTurn();
        }
    }
}

function nextTurn() {
    if (state.currentState === GameState.GAMEOVER) return;

    if (state.currentMode === 'MULTI' && currentRoomId !== null && state.isMyTurn) {
        socket.emit('end_turn', { roomId: currentRoomId });
        state.isMyTurn = false;
        document.getElementById('find-block-btn').style.display = 'none';
    } else if (state.currentMode === 'SOLO' || currentRoomId === null) {
        state.currentPlayerIndex = (state.currentPlayerIndex + 1) % state.players.length;
        startTurn();
    }
}

function executeBotTurn() {
    const thinkTime = 2000 + Math.random() * 2000;

    botActionTimeout = setTimeout(() => {
        if (state.currentState === GameState.GAMEOVER) return;

        const topLayerIndex = state.currentTopLayer - 1;
        const validBlocks = blockDataList.filter(data => {
            return data.layer < topLayerIndex && Math.abs(data.body.position.y) > 0.5;
        });

        if (validBlocks.length > 0) {
            let targetData = null;
            const layerCounts = {};
            validBlocks.forEach(data => { layerCounts[data.layer] = (layerCounts[data.layer] || 0) + 1; });

            const safeCenterBlocks = validBlocks.filter(d => layerCounts[d.layer] === 3 && d.index === 1);
            const safeSideBlocks = validBlocks.filter(d => layerCounts[d.layer] === 3 && d.index !== 1 && (topLayerIndex - d.layer > 3));
            const hasCenter = safeCenterBlocks.length > 0, hasSide = safeSideBlocks.length > 0;

            if (hasCenter && hasSide) targetData = Math.random() < 0.7 ? safeCenterBlocks[Math.floor(Math.random() * safeCenterBlocks.length)] : safeSideBlocks[Math.floor(Math.random() * safeSideBlocks.length)];
            else if (hasCenter) targetData = safeCenterBlocks[Math.floor(Math.random() * safeCenterBlocks.length)];
            else if (hasSide) targetData = safeSideBlocks[Math.floor(Math.random() * safeSideBlocks.length)];
            else targetData = validBlocks[Math.floor(Math.random() * validBlocks.length)];

            const targetBody = targetData.body;
            const instanceId = targetData.id;

            state.responsiblePlayerIndex = state.currentPlayerIndex;
            setCurrentDragId(instanceId);
            currentDragBlockBody = targetBody;
            state.activeBlockId = targetData.id;

            setInstanceColor(instanceId, 0xff3333);
            const msgEl = document.getElementById('phase-message');
            msgEl.innerText = "뺄 블록을 고르는 중..."; msgEl.classList.add('visible');

            setTimeout(() => {
                if (state.currentState === GameState.GAMEOVER) return;
                msgEl.innerText = `${state.players[state.currentPlayerIndex].name}님이 블록을 뺍니다!`;
                state.currentState = GameState.DRAGGING;

                targetBody.type = CANNON.Body.KINEMATIC; state.bodies.forEach(b => b.wakeUp());
                const shape = targetBody.shapes[0]; const isLongX = shape.halfExtents.x > shape.halfExtents.z;
                const pullDir = new CANNON.Vec3(); const blockIndex = targetData.index;

                if (blockIndex === 1) {
                    if (isLongX) pullDir.set(targetBody.position.x >= 0 ? 1 : -1, 0, 0); else pullDir.set(0, 0, targetBody.position.z >= 0 ? 1 : -1);
                } else {
                    if (isLongX) pullDir.set(0, 0, targetBody.position.z >= 0 ? 1 : -1); else pullDir.set(targetBody.position.x >= 0 ? 1 : -1, 0, 0);
                }

                targetBody.velocity.set(pullDir.x * 2, 0, pullDir.z * 2);
                setTimeout(() => {
                    if (state.currentState === GameState.GAMEOVER) return;
                    targetBody.velocity.set(pullDir.x * 10, 0, pullDir.z * 10);

                    setTimeout(() => {
                        if (state.currentState === GameState.GAMEOVER) return;
                        targetBody.velocity.set(0, 0, 0); resetInstanceColor(instanceId);
                        enterStackingMode(targetBody);

                        setTimeout(() => {
                            if (state.currentState === GameState.GAMEOVER) return;
                            if (Math.random() > 0.5) toggleStackingRotation();

                            let dropAttempted = false;
                            const checkTimingInterval = setInterval(() => {
                                if (state.currentState !== GameState.STACKING || dropAttempted) { clearInterval(checkTimingInterval); return; }
                                const distFromCenter = Math.sqrt(Math.pow(targetBody.position.x, 2) + Math.pow(targetBody.position.z, 2));
                                if (distFromCenter < 0.6) { dropAttempted = true; clearInterval(checkTimingInterval); dropStackingBlock(); }
                            }, 20);

                            setTimeout(() => {
                                if (state.currentState === GameState.STACKING && !dropAttempted) { dropAttempted = true; clearInterval(checkTimingInterval); dropStackingBlock(); }
                            }, 3000);
                        }, 1000);
                    }, 300);
                }, 300);
            }, 1500);
        } else { nextTurn(); }
    }, thinkTime);
}

function startVerificationPhase(isInitiator = true) {
    state.currentState = GameState.VERIFYING;

    if (state.currentMode === 'MULTI') document.getElementById(`status-${state.currentPlayerIndex}`).innerText = "안전 확인 중...";

    const verifyOverlay = document.getElementById('verify-overlay');
    const verifyCountText = document.getElementById('verify-count');
    verifyOverlay.style.display = 'block';

    let countDown = 3; verifyCountText.innerText = countDown;
    verifyCountText.style.animation = 'none'; void verifyCountText.offsetWidth; verifyCountText.style.animation = 'popIn 0.5s';

    clearInterval(verifyInterval);
    verifyInterval = setInterval(() => {
        if (state.currentState === GameState.GAMEOVER) { clearInterval(verifyInterval); verifyOverlay.style.display = 'none'; return; }
        countDown--;
        if (countDown > 0) {
            verifyCountText.innerText = countDown; verifyCountText.style.animation = 'none'; void verifyCountText.offsetWidth; verifyCountText.style.animation = 'popIn 0.5s';
        } else {
            clearInterval(verifyInterval); verifyOverlay.style.display = 'none';
            if (state.currentState !== GameState.GAMEOVER) {
                state.score += 10; document.getElementById('score-value').innerText = state.score;
                showFloatText(new THREE.Vector3(0, (state.currentTopLayer + 1) * BLOCK_HEIGHT, 0), "성공! (+10)", "success");

                if (isInitiator) {
                    nextTurn();
                }
            }
        }
    }, 1000);
}

function checkTowerFellDown() {
    if (performance.now() - state.gameStartTime < 4000) return false;
    for (let i = 0; i < blockDataList.length; i++) {
        const data = blockDataList[i]; const body = data.body;
        if (body === currentDragBlockBody && state.currentState !== GameState.DROPPING) continue;
        if (data.layer > 0) {
            if (body.position.y < BLOCK_HEIGHT * 0.9) {
                if (Math.sqrt(body.position.x ** 2 + body.position.z ** 2) > 6.0) return "블록 이탈";
                const worldUp = new CANNON.Vec3(); body.quaternion.vmult(new CANNON.Vec3(0, 1, 0), worldUp);
                if (worldUp.y < 0.8) return "기울어짐";
            }
            if (Math.sqrt(body.position.x ** 2 + body.position.z ** 2) > 12) return "블록 날아감";
        }
    }
    return false;
}

function triggerGameOver(reasonStr, isFromServer = false) {
    if (state.currentState === GameState.GAMEOVER) return;

    state.currentState = GameState.GAMEOVER;
    clearInterval(verifyInterval); clearTimeout(botActionTimeout);
    document.getElementById('verify-overlay').style.display = 'none';
    document.getElementById('action-controls').classList.remove('visible');
    document.getElementById('find-block-btn').style.display = 'none';

    let loserText = "게임 오버!"; let blameText = reasonStr || "탑이 무너졌습니다!";

    if (state.currentMode === 'MULTI') {
        document.getElementById('go-score-container').style.display = 'none';
        document.getElementById('btn-show-leaderboard').style.display = 'none';

        const loser = state.players[state.responsiblePlayerIndex];
        if (loser) {
            loserText = `${loser.name} 패배!`;
            blameText = `${loser.name} 님이 탑을 무너뜨렸습니다!<br><span class="sub-text">(${reasonStr || '탑 붕괴'})</span>`;
            addChatSystemMsg(`[시스템] ${loser.name} 패배!`);
        }

        if (!isFromServer && loser && loser.id === socket.id && currentRoomId !== null) {
            socket.emit('player_game_over', { roomId: currentRoomId, loserId: socket.id, reason: reasonStr });
        }
    } else {
        document.getElementById('go-score-container').style.display = 'block';
        document.getElementById('final-score').innerText = state.score;
        blameText = `조심 좀 하지 그랬어요...<br><span class="sub-text">(${reasonStr || '탑 붕괴'})</span>`;
        saveHighScore(state.score); document.getElementById('btn-show-leaderboard').style.display = 'inline-block';
    }

    document.querySelector('.go-title').innerText = loserText;
    document.getElementById('go-reason').innerHTML = blameText;

    const btnGroup = document.getElementById('go-btn-group');
    if (state.currentMode === 'MULTI') {
        btnGroup.innerHTML = `
            <button class="btn-large btn-blue" id="btn-rematch">🔄 다시 매칭하기</button>
            <button class="btn-large" id="btn-quit-multi" style="background:#757575;">나가기</button>
        `;
        document.getElementById('btn-rematch').addEventListener('click', startMatchmaking);
        document.getElementById('btn-quit-multi').addEventListener('click', showModeSelect);
    } else {
        btnGroup.innerHTML = `
            <button class="btn-large btn-blue" id="btn-retry">🔄 다시 도전하기</button>
            <button class="btn-large" id="btn-quit-solo" style="background:#757575;">메뉴로</button>
        `;
        document.getElementById('btn-retry').addEventListener('click', resetGame);
        document.getElementById('btn-quit-solo').addEventListener('click', showModeSelect);
    }

    const overlay = document.getElementById('game-over-overlay');
    overlay.style.display = 'flex'; setTimeout(() => overlay.classList.add('visible'), 10);
    controls.enabled = true; controls.autoRotate = true;
    document.getElementById('phase-message').classList.remove('visible'); dropShadowHelper.visible = false;
}

function resetGame() {
    controls.autoRotate = false;
    document.getElementById('phase-message').classList.remove('visible');
    document.getElementById('action-controls').classList.remove('visible');
    document.getElementById('game-over-overlay').classList.remove('visible');
    document.getElementById('verify-overlay').style.display = 'none';
    document.getElementById('leaderboard-modal').style.display = 'none';

    clearInterval(verifyInterval); clearTimeout(botActionTimeout);
    setTimeout(() => document.getElementById('game-over-overlay').style.display = 'none', 500);

    dropShadowHelper.visible = false;
    createTower();

    if (state.currentMode === 'SOLO') {
        state.currentState = GameState.IDLE; state.turnStartTime = performance.now();
        state.isMyTurn = true; state.responsiblePlayerIndex = 0;
        document.getElementById('find-block-btn').style.display = 'block';
    } else {
        startTurn();
    }
}

function findLostBlock() {
    if (state.currentState === GameState.GAMEOVER) return;
    if (state.currentState === GameState.DRAGGING && currentDragBlockBody) { enterStackingMode(currentDragBlockBody); cleanUpPhysicsDrag(); return; }
    if (state.activeBlockId !== null) { const data = blockDataList.find(d => d.id === state.activeBlockId); if (data) { enterStackingMode(data.body); return; } }
    for (let b of state.bodies) { if (b.position.y > 0 && (Math.abs(b.position.x) > 30 || Math.abs(b.position.z) > 30)) { enterStackingMode(b); return; } }
    showFloatText(new THREE.Vector3(0, 10, 0), "사라진 블록이 없어요", "warn");
}

function showFloatText(pos, text, type) {
    _vec3.set(pos.x, pos.y, pos.z).project(camera);
    const x = (_vec3.x * .5 + .5) * window.innerWidth; const y = (-(_vec3.y * .5) + .5) * window.innerHeight;
    const el = document.createElement('div'); el.className = 'float-msg ' + (type === 'warn' ? 'msg-warn' : 'msg-success');
    el.innerText = text; el.style.left = x + 'px'; el.style.top = y + 'px';
    document.body.appendChild(el); setTimeout(() => el.remove(), 1000);
}

function animate() {
    requestAnimationFrame(animate);
    const time = performance.now() / 1000;

    if (state.currentState !== GameState.GAMEOVER && world) {
        updateTimerUI();

        // 🚨 버그 수정: 봇 매치(멀티모드이지만 방 ID가 없는 오프라인 상태)일 때도 로컬 물리 연산을 켜야 봇이 움직입니다.
        const isBotMatch = state.currentMode === 'MULTI' && currentRoomId === null;
        const isLocalPhysicsActive = state.currentMode === 'SOLO' || state.isMyTurn || isBotMatch;

        if (isLocalPhysicsActive) {
            stepPhysics(1 / 60);

            if (time - state.lastCheckTime > 0.25) {
                const fallReason = checkTowerFellDown();
                if (fallReason) triggerGameOver(fallReason);
                state.lastCheckTime = time;
            }

            if (state.currentMode === 'MULTI' && currentRoomId !== null) {
                if (time - lastSyncTime > 0.05) {
                    const syncData = state.bodies.map(b => ({
                        px: b.position.x, py: b.position.y, pz: b.position.z,
                        qx: b.quaternion.x, qy: b.quaternion.y, qz: b.quaternion.z, qw: b.quaternion.w
                    }));
                    socket.emit('sync_physics', { roomId: currentRoomId, bodies: syncData });
                    lastSyncTime = time;
                }
            }
        }

        if (state.currentState === GameState.DRAGGING && currentDragBlockBody && dragBody) {
            const startPos = new CANNON.Vec3();
            currentDragBlockBody.pointToWorldFrame(dragLocalPoint, startPos);
            const dir = new THREE.Vector3().subVectors(dragBody.position, startPos);
            const len = dir.length();

            if (len > 0.1) {
                arrowHelper.visible = true; arrowHelper.position.copy(startPos); arrowHelper.setDirection(dir.normalize());
                const al = Math.min(len * 1.5, 15); arrowHelper.setLength(al, al * 0.2, al * 0.1);
                arrowHelper.setColor(new THREE.Color().setHSL(0.15 - (Math.min(len / 8, 1.0) * 0.15), 1.0, 0.5));
            } else { arrowHelper.visible = false; }

            const distSq = currentDragBlockBody.position.x ** 2 + currentDragBlockBody.position.z ** 2;
            if (distSq > 144) { enterStackingMode(currentDragBlockBody); cleanUpPhysicsDrag(); } else if (distSq > 2500) cancelDrag(true);

        } else { arrowHelper.visible = false; }

        if (state.currentState === GameState.STACKING && currentDragBlockBody) {
            applyStackingTransform(currentDragBlockBody, time);
            if (isLocalPhysicsActive) {
                currentDragBlockBody.velocity.set(0, 0, 0); currentDragBlockBody.angularVelocity.set(0, 0, 0);
            }
        }
    }

    renderGraphics();
}