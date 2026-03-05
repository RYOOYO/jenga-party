// 게임의 전반적인 상태를 정의하고 관리하는 파일입니다.
export const GameState = {
    IDLE: 'idle',
    DRAGGING: 'dragging',
    STACKING: 'stacking',
    DROPPING: 'dropping',
    VERIFYING: 'verifying',
    GAMEOVER: 'gameover',
    WAIT_TURN: 'wait_turn'
};

export const state = {
    // 1. 현재 게임 흐름 상태
    currentState: GameState.WAIT_TURN,
    currentMode: 'SOLO',

    // 2. 젠가 타워 및 조작 관련 상태
    score: 0,
    currentTopLayer: 12,
    blocksInTopLayer: 0,
    activeBlockId: null,
    isStackingRotated: false,
    stackingDepthOffset: 0,
    stackingFineAngle: 0,

    // 3. 멀티플레이어 관련 상태
    isMyTurn: false,
    myNickname: "",
    myAvatar: "🐶",
    players: [],
    currentPlayerIndex: 0,
    responsiblePlayerIndex: 0,

    // 4. 타이머 및 시간 상태
    turnStartTime: 0,
    TURN_LIMIT: 30,
    gameStartTime: 0,
    lastCheckTime: 0,

    // 5. 그래픽 및 물리 배열 (다른 모듈에서 공유 사용)
    meshes: [],
    bodies: []
};

// 전역 봇 및 아바타 데이터
export const botNames = ['알파고', '무야호', '젠가장인', '손떨림', '수전증', '초보봇', '고인물', '침착맨', '파괴왕'];
export const avatarsList = ['🐶', '🐱', '🦊', '🐼', '🐸', '🐷', '🐵', '🐯', '🐰', '🦄', '🐧', '😎', '🤖', '👻'];
export const colors = ['#e53935', '#1e88e5', '#43a047', '#8e24aa', '#f4511e', '#00acc1'];
export const badWords = ['시발', '씨발', '병신', '개새', '엠창', '애미', '씨벌', '섹스'];
