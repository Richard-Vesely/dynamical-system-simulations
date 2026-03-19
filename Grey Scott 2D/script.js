// Grey-Scott 2D Reaction-Diffusion — GPU-accelerated via Three.js shaders
// U stored in red channel, V stored in green channel

const canvas = document.getElementById('glCanvas');
const W = canvas.width;
const H = canvas.height;

// --- Three.js setup ---
const scene = new THREE.Scene();
const camera = new THREE.Camera();
const renderer = new THREE.WebGLRenderer({ canvas });
renderer.setSize(W, H);

// Check for float texture support
const gl = renderer.getContext();
if (!gl.getExtension('OES_texture_float')) {
    alert('Floating point textures not supported on this device.');
}

// Ping-pong render targets (float textures for numerical precision)
const rtOpts = {
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat
};
let rtA = new THREE.WebGLRenderTarget(W, H, rtOpts);
let rtB = new THREE.WebGLRenderTarget(W, H, rtOpts);

// --- Shared vertex shader ---
const vertexShader = `
    void main() {
        gl_Position = vec4(position, 1.0);
    }
`;

// --- Simulation shader (Grey-Scott computation step) ---
const simulationFragShader = `
    precision highp float;

    uniform sampler2D uState;
    uniform vec2 uResolution;
    uniform float uFeedRate;
    uniform float uKillRate;
    uniform float uDiffU;
    uniform float uDiffV;
    uniform float uDt;

    void main() {
        vec2 uv = gl_FragCoord.xy / uResolution;
        vec2 texel = 1.0 / uResolution;

        // Sample center and 4 neighbours (wrapping via texture coords)
        vec4 center = texture2D(uState, uv);
        vec4 left   = texture2D(uState, uv + vec2(-texel.x, 0.0));
        vec4 right  = texture2D(uState, uv + vec2( texel.x, 0.0));
        vec4 top    = texture2D(uState, uv + vec2(0.0,  texel.y));
        vec4 bottom = texture2D(uState, uv + vec2(0.0, -texel.y));

        float u = center.r;
        float v = center.g;

        // Discrete Laplacian (5-point stencil)
        float lapU = left.r + right.r + top.r + bottom.r - 4.0 * u;
        float lapV = left.g + right.g + top.g + bottom.g - 4.0 * v;

        // Grey-Scott equations
        float uvv = u * v * v;
        float du = uDiffU * lapU - uvv + uFeedRate * (1.0 - u);
        float dv = uDiffV * lapV + uvv - (uFeedRate + uKillRate) * v;

        float newU = u + uDt * du;
        float newV = v + uDt * dv;

        // Clamp to valid range
        newU = clamp(newU, 0.0, 1.0);
        newV = clamp(newV, 0.0, 1.0);

        gl_FragColor = vec4(newU, newV, 0.0, 1.0);
    }
`;

// --- Seed shader (click to add V perturbation) ---
const seedFragShader = `
    precision highp float;

    uniform sampler2D uState;
    uniform vec2 uResolution;
    uniform vec2 uSeedPos;
    uniform float uSeedRadius;
    uniform float uSeedActive;

    void main() {
        vec2 uv = gl_FragCoord.xy / uResolution;
        vec4 current = texture2D(uState, uv);

        if (uSeedActive > 0.5) {
            float dist = distance(gl_FragCoord.xy, uSeedPos);
            if (dist < uSeedRadius) {
                // Add random-ish perturbation to V, reduce U
                float intensity = 1.0 - (dist / uSeedRadius);
                float noise = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
                float v = current.g + intensity * (0.8 + 0.2 * noise);
                float u = current.r * (1.0 - 0.5 * intensity);
                gl_FragColor = vec4(clamp(u, 0.0, 1.0), clamp(v, 0.0, 1.0), 0.0, 1.0);
                return;
            }
        }
        gl_FragColor = current;
    }
`;

// --- Display shader (color mapping) ---
const displayFragShader = `
    precision highp float;

    uniform sampler2D uState;
    uniform vec2 uResolution;

    // Beautiful colour map based on U-V concentrations
    vec3 colorMap(float u, float v) {
        // Dark background where U~1, V~0 (unreacted)
        // Vibrant colors where V is present (reaction product)
        float reaction = v;
        float substrate = 1.0 - u;

        // Multi-stop gradient for visual richness
        vec3 c1 = vec3(0.05, 0.05, 0.15);  // deep navy (no reaction)
        vec3 c2 = vec3(0.1, 0.3, 0.6);     // blue
        vec3 c3 = vec3(0.0, 0.7, 0.7);     // cyan
        vec3 c4 = vec3(0.9, 0.9, 0.2);     // yellow
        vec3 c5 = vec3(1.0, 0.4, 0.1);     // orange

        float t = clamp(reaction * 3.0, 0.0, 1.0);

        vec3 color;
        if (t < 0.25) {
            color = mix(c1, c2, t * 4.0);
        } else if (t < 0.5) {
            color = mix(c2, c3, (t - 0.25) * 4.0);
        } else if (t < 0.75) {
            color = mix(c3, c4, (t - 0.5) * 4.0);
        } else {
            color = mix(c4, c5, (t - 0.75) * 4.0);
        }

        return color;
    }

    void main() {
        vec2 uv = gl_FragCoord.xy / uResolution;
        vec4 state = texture2D(uState, uv);
        vec3 col = colorMap(state.r, state.g);
        gl_FragColor = vec4(col, 1.0);
    }
`;

// --- Uniforms ---
const simUniforms = {
    uState: { value: null },
    uResolution: { value: new THREE.Vector2(W, H) },
    uFeedRate: { value: 0.037 },
    uKillRate: { value: 0.06 },
    uDiffU: { value: 0.21 },
    uDiffV: { value: 0.105 },
    uDt: { value: 1.0 }
};

const seedUniforms = {
    uState: { value: null },
    uResolution: { value: new THREE.Vector2(W, H) },
    uSeedPos: { value: new THREE.Vector2(-100, -100) },
    uSeedRadius: { value: 12.0 },
    uSeedActive: { value: 0.0 }
};

const displayUniforms = {
    uState: { value: null },
    uResolution: { value: new THREE.Vector2(W, H) }
};

// --- Materials ---
const simMaterial = new THREE.ShaderMaterial({
    uniforms: simUniforms,
    vertexShader,
    fragmentShader: simulationFragShader
});

const seedMaterial = new THREE.ShaderMaterial({
    uniforms: seedUniforms,
    vertexShader,
    fragmentShader: seedFragShader
});

const displayMaterial = new THREE.ShaderMaterial({
    uniforms: displayUniforms,
    vertexShader,
    fragmentShader: displayFragShader
});

// --- Fullscreen quad ---
const plane = new THREE.PlaneGeometry(2, 2);
const quad = new THREE.Mesh(plane, simMaterial);
scene.add(quad);

// --- Initialize state: U=1 everywhere, V=0 everywhere, with a seeded center ---
function initializeState() {
    const size = W * H * 4;
    const data = new Float32Array(size);

    for (let i = 0; i < W * H; i++) {
        data[i * 4 + 0] = 1.0; // U = 1
        data[i * 4 + 1] = 0.0; // V = 0
        data[i * 4 + 2] = 0.0;
        data[i * 4 + 3] = 1.0;
    }

    // Seed a cluster of V in the center with some noise
    const cx = W / 2;
    const cy = H / 2;
    const seedR = 20;

    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const dx = x - cx;
            const dy = y - cy;
            if (dx * dx + dy * dy < seedR * seedR) {
                const idx = (y * W + x) * 4;
                const noise = Math.random() * 0.1;
                data[idx + 0] = 0.5 + noise;  // U perturbed
                data[idx + 1] = 0.25 + noise;  // V seeded
            }
        }
    }

    const texture = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.needsUpdate = true;

    // Copy initial data into both render targets
    const initMaterial = new THREE.ShaderMaterial({
        uniforms: { uTexture: { value: texture } },
        vertexShader,
        fragmentShader: `
            precision highp float;
            uniform sampler2D uTexture;
            void main() {
                vec2 uv = gl_FragCoord.xy / vec2(${W}.0, ${H}.0);
                gl_FragColor = texture2D(uTexture, uv);
            }
        `
    });

    quad.material = initMaterial;
    renderer.setRenderTarget(rtA);
    renderer.render(scene, camera);
    renderer.setRenderTarget(rtB);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
}

initializeState();

// --- Simulation step ---
function simulationStep() {
    quad.material = simMaterial;
    simUniforms.uState.value = rtA.texture;
    renderer.setRenderTarget(rtB);
    renderer.render(scene, camera);

    // Swap
    const tmp = rtA;
    rtA = rtB;
    rtB = tmp;
}

// --- Seed (on click) ---
function seedAt(px, py) {
    quad.material = seedMaterial;
    seedUniforms.uState.value = rtA.texture;
    seedUniforms.uSeedPos.value.set(px, py);
    seedUniforms.uSeedActive.value = 1.0;
    renderer.setRenderTarget(rtB);
    renderer.render(scene, camera);

    const tmp = rtA;
    rtA = rtB;
    rtB = tmp;

    seedUniforms.uSeedActive.value = 0.0;
}

// --- Display ---
function display() {
    quad.material = displayMaterial;
    displayUniforms.uState.value = rtA.texture;
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
}

// --- Animation loop ---
let paused = false;
let stepsPerFrame = 16;

function animate() {
    requestAnimationFrame(animate);
    if (!paused) {
        for (let i = 0; i < stepsPerFrame; i++) {
            simulationStep();
        }
    }
    display();
}
animate();

// --- UI wiring ---
const sliders = {
    feedRate: { uniform: simUniforms.uFeedRate, display: 'feedRate-val', decimals: 3 },
    killRate: { uniform: simUniforms.uKillRate, display: 'killRate-val', decimals: 3 },
    diffU:    { uniform: simUniforms.uDiffU,    display: 'diffU-val',    decimals: 3 },
    diffV:    { uniform: simUniforms.uDiffV,    display: 'diffV-val',    decimals: 3 }
};

Object.keys(sliders).forEach(id => {
    const el = document.getElementById(id);
    const cfg = sliders[id];
    el.addEventListener('input', () => {
        const val = parseFloat(el.value);
        cfg.uniform.value = val;
        document.getElementById(cfg.display).textContent = val.toFixed(cfg.decimals);
    });
});

// Click to seed
canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = W / rect.width;
    const scaleY = H / rect.height;
    const px = (e.clientX - rect.left) * scaleX;
    const py = (rect.height - (e.clientY - rect.top)) * scaleY; // Flip Y
    seedAt(px, py);
});

// Drag to paint
let isDragging = false;
canvas.addEventListener('mousedown', (e) => {
    isDragging = true;
});
canvas.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = W / rect.width;
    const scaleY = H / rect.height;
    const px = (e.clientX - rect.left) * scaleX;
    const py = (rect.height - (e.clientY - rect.top)) * scaleY;
    seedAt(px, py);
});
canvas.addEventListener('mouseup', () => { isDragging = false; });
canvas.addEventListener('mouseleave', () => { isDragging = false; });

// Preset buttons
document.querySelectorAll('.preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const f = parseFloat(btn.dataset.f);
        const k = parseFloat(btn.dataset.k);
        const du = parseFloat(btn.dataset.du);
        const dv = parseFloat(btn.dataset.dv);

        simUniforms.uFeedRate.value = f;
        simUniforms.uKillRate.value = k;
        simUniforms.uDiffU.value = du;
        simUniforms.uDiffV.value = dv;

        document.getElementById('feedRate').value = f;
        document.getElementById('killRate').value = k;
        document.getElementById('diffU').value = du;
        document.getElementById('diffV').value = dv;

        document.getElementById('feedRate-val').textContent = f.toFixed(3);
        document.getElementById('killRate-val').textContent = k.toFixed(3);
        document.getElementById('diffU-val').textContent = du.toFixed(3);
        document.getElementById('diffV-val').textContent = dv.toFixed(3);

        // Highlight active preset
        document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        // Reset simulation with new params
        initializeState();
    });
});

// Reset button
document.getElementById('resetBtn').addEventListener('click', () => {
    initializeState();
});

// Pause button
document.getElementById('pauseBtn').addEventListener('click', () => {
    paused = !paused;
    document.getElementById('pauseBtn').textContent = paused ? 'Play' : 'Pause';
});

// Steps per frame
document.getElementById('stepsPerFrame').addEventListener('change', (e) => {
    stepsPerFrame = parseInt(e.target.value);
});
