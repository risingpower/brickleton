import {
  BufferAttribute,
  BufferGeometry,
  Color,
  MeshPhysicalMaterial,
  type WebGLProgramParametersWithUniforms,
} from "three";

/** A baked (or full-brick) mesh as the baker writes it: LDraw units and axes (-Y up). */
export interface BakedMeshData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colours: Uint8Array;
  /** Index into the model's part-ID table, per vertex. */
  readonly parts: Uint16Array;
  readonly indices: Uint32Array;
  /** Opaque triangles come first; the rest are transparent. */
  readonly opaqueIndexCount: number;
}

/** LDraw units per world unit: the world is measured in studs. */
export const LDU_PER_STUD = 20;

/**
 * A three.js geometry in world units (studs, +Y up), with the part index as the `partIndex`
 * attribute. Group 0 is opaque, group 1 transparent (pair it with `brickMaterials()`).
 */
export function bakedGeometry(mesh: BakedMeshData): BufferGeometry {
  const n = mesh.positions.length / 3;
  const positions = new Float32Array(n * 3);
  const normals = new Float32Array(n * 3);
  // LDraw is right-handed with -Y up; turning it 180 degrees about X gives three.js's +Y up
  // without mirroring (negating Y alone would be a reflection and mirror every build).
  for (let v = 0; v < n; v++) {
    positions[v * 3] = (mesh.positions[v * 3] ?? 0) / LDU_PER_STUD;
    positions[v * 3 + 1] = -(mesh.positions[v * 3 + 1] ?? 0) / LDU_PER_STUD;
    positions[v * 3 + 2] = -(mesh.positions[v * 3 + 2] ?? 0) / LDU_PER_STUD;
    normals[v * 3] = mesh.normals[v * 3] ?? 0;
    normals[v * 3 + 1] = -(mesh.normals[v * 3 + 1] ?? 0);
    normals[v * 3 + 2] = -(mesh.normals[v * 3 + 2] ?? 0);
  }
  // A rotation keeps each triangle's winding, so the indices are used as they are.
  const indices = new Uint32Array(mesh.indices);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setAttribute("color", new BufferAttribute(mesh.colours, 4, true));
  geometry.setAttribute("partIndex", new BufferAttribute(mesh.parts, 1));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.addGroup(0, mesh.opaqueIndexCount, 0);
  if (mesh.indices.length > mesh.opaqueIndexCount) {
    geometry.addGroup(mesh.opaqueIndexCount, mesh.indices.length - mesh.opaqueIndexCount, 1);
  }
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

/**
 * How much it is night, 0 (day) to 1, shared by every brick material: windows, lamps and anything
 * else see-through glow warm in the evening.
 */
export const NIGHT = { value: 0 };

/** The evening glow for a see-through material's shader: warm light from glass and lamps. */
export function glowAtNight(shader: WebGLProgramParametersWithUniforms): void {
  shader.uniforms["uNight"] = NIGHT;
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nuniform float uNight;")
    .replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.78, 0.45) * uNight * 1.6 * (0.35 + diffuseColor.rgb);",
    );
}

/**
 * Baked colours are LDraw's sRGB bytes, but three.js treats vertex colours as linear and lights
 * them as such, which drew every colour far too pale (dark bluish grey near white). This decodes
 * them to linear in the vertex shader, keeping the bytes exact. Every brick material needs it.
 */
export function linearColours(shader: WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader.replace(
    "#include <color_vertex>",
    [
      "#include <color_vertex>",
      "#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )",
      "vColor.rgb = mix(vColor.rgb / 12.92, pow((vColor.rgb + 0.055) / 1.055, vec3(2.4)), step(0.04045, vColor.rgb));",
      "#endif",
    ].join("\n"),
  );
}

/** Opaque and transparent brick materials sharing one highlight: the part index to tint, or -1. */
export interface BrickMaterials {
  readonly materials: [MeshPhysicalMaterial, MeshPhysicalMaterial];
  highlight(partIndex: number): void;
  highlighted(): number;
}

export function brickMaterials(): BrickMaterials {
  const uniforms = {
    uHighlightPart: { value: -1 },
    uHighlightColour: { value: new Color(0xffd400) },
  };
  const inject = (shader: WebGLProgramParametersWithUniforms): void => {
    Object.assign(shader.uniforms, uniforms);
    linearColours(shader);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float partIndex;\nvarying float vPartIndex;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPartIndex = partIndex;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float uHighlightPart;\nuniform vec3 uHighlightColour;\nvarying float vPartIndex;",
      )
      .replace(
        "#include <color_fragment>",
        [
          "#include <color_fragment>",
          // Slight brightness variation brick to brick (about 1.5% either way), as in the look test.
          "diffuseColor.rgb *= 1.0 + (fract(sin(vPartIndex * 12.9898 + 4.1414) * 43758.5453) - 0.5) * 0.03;",
          "if (abs(vPartIndex - uHighlightPart) < 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, uHighlightColour, 0.85);",
        ].join("\n"),
      )
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\nif (abs(vPartIndex - uHighlightPart) < 0.5) totalEmissiveRadiance += uHighlightColour * 0.35;",
      );
  };
  // Glossy plastic with a light clearcoat: the look test's material.
  const opaque = new MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.3,
    metalness: 0,
    clearcoat: 0.35,
    clearcoatRoughness: 0.22,
  });
  const transparent = new MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.05,
    metalness: 0,
    transparent: true,
    depthWrite: false,
  });
  opaque.onBeforeCompile = inject;
  opaque.customProgramCacheKey = () => "brick-highlight";
  transparent.onBeforeCompile = (shader) => {
    inject(shader);
    glowAtNight(shader);
  };
  transparent.customProgramCacheKey = () => "brick-highlight-glow";
  return {
    materials: [opaque, transparent],
    highlight: (partIndex) => {
      uniforms.uHighlightPart.value = partIndex;
    },
    highlighted: () => uniforms.uHighlightPart.value,
  };
}
