import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { state } from './state.js';

export let scene, camera, renderer, controls;
export let dragPlane, mouseHelper, arrowHelper, dropShadowHelper;

export let instancedMesh;
const dummy = new THREE.Object3D();
const color = new THREE.Color();
export let blockDataList = [];

export let currentDragInstanceId = null;
export let currentHoverInstanceId = null;

export const raycaster = new THREE.Raycaster();
export const mouse = new THREE.Vector2();
export const _vec3 = new THREE.Vector3();

export const BLOCK_WIDTH = 2.5;
export const BLOCK_HEIGHT = 1.5;
export const BLOCK_DEPTH = 7.5;
export const INITIAL_LAYERS = 12;
export const TOTAL_BLOCKS = INITIAL_LAYERS * 3;

export function initGraphics() {
    const container = document.getElementById('game-container');

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0xFFE4E1);
    scene.fog = new THREE.Fog(0xFFE4E1, 40, 120);

    camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(35, 35, 35);
    camera.lookAt(0, 5, 0);

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    container.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 1.8));
    const dirLight = new THREE.DirectionalLight(0xffffff, 2.0);
    dirLight.position.set(20, 50, 20);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 1024;
    dirLight.shadow.mapSize.height = 1024;
    scene.add(dirLight);

    createVisualGround();
    setupHelpers();

    controls = new OrbitControls(camera, renderer.domElement);
    controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    controls.enableZoom = true;
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.autoRotate = true;

    window.addEventListener('resize', onResize);
}

function createVisualGround() {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#ffe0b2';
    for (let y = 0; y < 256; y += 32) {
        for (let x = 0; x < 256; x += 32) {
            if ((x / 32 + y / 32) % 2 === 0) ctx.fillRect(x, y, 32, 32);
        }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(16, 16);

    const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(200, 200),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.receiveShadow = true;
    scene.add(mesh);
}

function setupHelpers() {
    dragPlane = new THREE.Mesh(new THREE.PlaneGeometry(10000, 10000), new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }));
    scene.add(dragPlane);

    mouseHelper = new THREE.Mesh(new THREE.SphereGeometry(0.2), new THREE.MeshBasicMaterial({ color: 0x00b0ff }));
    scene.add(mouseHelper);

    arrowHelper = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 0), 1, 0xffeb3b);
    arrowHelper.visible = false;
    scene.add(arrowHelper);

    dropShadowHelper = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x333333, transparent: true, opacity: 0.3, side: THREE.DoubleSide }));
    dropShadowHelper.rotation.x = -Math.PI / 2;
    dropShadowHelper.visible = false;
    scene.add(dropShadowHelper);
}

export function createInstancedTower() {
    if (instancedMesh) {
        scene.remove(instancedMesh);
        instancedMesh.dispose();
    }

    blockDataList = [];
    currentDragInstanceId = null;
    currentHoverInstanceId = null;

    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshStandardMaterial({ roughness: 0.4 });

    instancedMesh = new THREE.InstancedMesh(geometry, material, TOTAL_BLOCKS);
    instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    instancedMesh.castShadow = true;
    instancedMesh.receiveShadow = true;

    scene.add(instancedMesh);
}

export function initInstanceData(instanceId, w, h, d, colorHex, layer, index, body) {
    dummy.scale.set(w, h, d);
    dummy.position.copy(body.position);
    dummy.quaternion.copy(body.quaternion);
    dummy.updateMatrix();

    instancedMesh.setMatrixAt(instanceId, dummy.matrix);

    color.setHex(colorHex);
    instancedMesh.setColorAt(instanceId, color);

    blockDataList[instanceId] = {
        id: instanceId,
        body: body,
        layer: layer,
        index: index,
        colorHex: colorHex,
        scale: new THREE.Vector3(w, h, d)
    };

    instancedMesh.instanceMatrix.needsUpdate = true;
    if (instancedMesh.instanceColor) instancedMesh.instanceColor.needsUpdate = true;
}

export function setInstanceColor(instanceId, hexColor) {
    if (instanceId === null || instanceId === undefined) return;
    color.setHex(hexColor);
    instancedMesh.setColorAt(instanceId, color);
    instancedMesh.instanceColor.needsUpdate = true;
}

export function resetInstanceColor(instanceId) {
    if (instanceId === null || instanceId === undefined) return;
    const originalHex = blockDataList[instanceId].colorHex;
    color.setHex(originalHex);
    instancedMesh.setColorAt(instanceId, color);
    instancedMesh.instanceColor.needsUpdate = true;
}

export function setCurrentHoverId(id) { currentHoverInstanceId = id; }
export function setCurrentDragId(id) { currentDragInstanceId = id; }

export function clearTowerGraphics() {
    if (instancedMesh) {
        scene.remove(instancedMesh);
        instancedMesh.dispose();
        instancedMesh = null;
    }
    blockDataList = [];
    currentDragInstanceId = null;
    currentHoverInstanceId = null;
}

export function updateGraphicsMouse(e) {
    const c = e.touches ? e.touches[0] : e;
    mouse.x = (c.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(c.clientY / window.innerHeight) * 2 + 1;
}

function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    updateGraphicsMouse({ clientX: window.innerWidth / 2, clientY: window.innerHeight / 2 });
}

export function renderGraphics() {
    if (instancedMesh && state.bodies.length > 0) {
        for (let i = 0; i < state.bodies.length; i++) {
            const body = state.bodies[i];
            const data = blockDataList[i];

            dummy.position.copy(body.position);
            dummy.quaternion.copy(body.quaternion);
            dummy.scale.copy(data.scale);
            dummy.updateMatrix();

            instancedMesh.setMatrixAt(i, dummy.matrix);
        }
        instancedMesh.instanceMatrix.needsUpdate = true;
    }

    controls.update();
    renderer.render(scene, camera);
}