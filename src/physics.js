import * as CANNON from 'cannon';
import { state, GameState } from './state.js';

export let world;
export let normalMaterial, slipperyMaterial;
export const GROUP_BLOCK = 1, GROUP_DRAG = 2;
export const BLOCK_MASS = 20;

// 드래그 관련 물리 변수
export let dragConstraint = null;
export let dragBody = null;
export let currentDragBlockBody = null;
export const dragLocalPoint = new CANNON.Vec3();

export function initPhysics() {
    world = new CANNON.World();
    world.gravity.set(0, -20, 0);
    world.broadphase = new CANNON.SAPBroadphase(world);
    world.solver.iterations = 80;
    world.allowSleep = true;

    normalMaterial = new CANNON.Material("normal");
    slipperyMaterial = new CANNON.Material("slippery");

    world.addContactMaterial(new CANNON.ContactMaterial(normalMaterial, normalMaterial, { friction: 0.4, restitution: 0.0 }));
    world.addContactMaterial(new CANNON.ContactMaterial(slipperyMaterial, normalMaterial, { friction: 0.0, restitution: 0.0 }));

    createGround();
}

function createGround() {
    const groundBody = new CANNON.Body({
        mass: 0,
        material: normalMaterial,
        collisionFilterGroup: GROUP_BLOCK,
        collisionFilterMask: GROUP_BLOCK
    });
    groundBody.addShape(new CANNON.Plane());
    groundBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
    world.addBody(groundBody);
}

export function createBlockBody(w, h, d, x, y, z, id) {
    const body = new CANNON.Body({
        mass: BLOCK_MASS,
        material: normalMaterial,
        collisionFilterGroup: GROUP_BLOCK,
        collisionFilterMask: GROUP_BLOCK
    });
    // 충돌 박스를 실제 메쉬보다 아주 살짝 작게 만들어 겹침 현상 방지
    body.addShape(new CANNON.Box(new CANNON.Vec3((w / 2) * 0.98, h / 2, (d / 2) * 0.98)));
    body.position.set(x, y, z);
    body.linearDamping = 0.4;
    body.angularDamping = 0.4;
    body.allowSleep = true;
    body.id = id;

    world.addBody(body);
    state.bodies.push(body);

    return body;
}

export function stepPhysics(deltaTime) {
    if (world) {
        world.step(deltaTime);
    }
}

// 봇이 블록을 뺄 때 호출되는 함수 (부드럽게 빼기 로직 적용)
export function startBotExtraction(body, pullDir) {
    body.type = CANNON.Body.KINEMATIC;
    state.bodies.forEach(b => b.wakeUp());

    // 1단계: 살살 빼기
    body.velocity.set(pullDir.x * 2, 0, pullDir.z * 2);

    // 0.3초 후 2단계: 휙 빼기
    setTimeout(() => {
        if (state.currentState === GameState.GAMEOVER) return;
        body.velocity.set(pullDir.x * 10, 0, pullDir.z * 10);
    }, 300);
}
