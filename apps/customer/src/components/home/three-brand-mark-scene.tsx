"use client";

import * as React from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { BrandMark } from "@avenick/ui";
import { MARK_RULE, MARK_SLAB } from "@avenick/ui/brand-mark-geometry";
import { platformName } from "@avenick/utils/portal-config";
import * as THREE from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { markFrameLoop, markYaw } from "./three-brand-mark";

type Tilt = { x: number; y: number };

const NETWORK_NODES: Array<[number, number, number]> = [
  [-2.55, 0.85, -0.35],
  [-1.65, -1.75, 0.15],
  [1.85, -1.5, -0.1],
  [2.55, 1.05, 0.2],
];

function SourcingNetwork({ animate }: { animate: boolean }) {
  const network = React.useRef<THREE.Group>(null);
  const links = React.useMemo(() => {
    const points: THREE.Vector3[] = [];
    for (const [x, y, z] of NETWORK_NODES) {
      points.push(new THREE.Vector3(0, 0, 0.1), new THREE.Vector3(x, y, z));
    }
    return new THREE.BufferGeometry().setFromPoints(points);
  }, []);

  React.useEffect(() => () => links.dispose(), [links]);

  useFrame((_, delta) => {
    if (!network.current || !animate) return;
    network.current.rotation.z += delta * 0.08;
  });

  return (
    <group ref={network} rotation={[0.12, -0.08, -0.08]}>
      <lineSegments geometry={links}>
        <lineBasicMaterial color="#d88724" transparent opacity={0.52} />
      </lineSegments>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.4, 0.018, 10, 96]} />
        <meshStandardMaterial color="#d88724" metalness={0.8} roughness={0.26} />
      </mesh>
      {NETWORK_NODES.map(([x, y, z], index) => (
        <group key={`${x}:${y}`} position={[x, y, z]}>
          <mesh>
            <icosahedronGeometry args={[index === 3 ? 0.22 : 0.16, 1]} />
            <meshStandardMaterial
              color={index === 3 ? "#f2a13b" : "#f7ecdc"}
              emissive={index === 3 ? "#6f3106" : "#24152d"}
              emissiveIntensity={0.28}
              metalness={0.62}
              roughness={0.25}
            />
          </mesh>
          <pointLight
            color={index === 3 ? "#f2a13b" : "#fff1d8"}
            intensity={index === 3 ? 1.3 : 0.35}
            distance={2.2}
          />
        </group>
      ))}
    </group>
  );
}

function Mark({ progress, tilt, animate }: { progress: number; tilt: Tilt; animate: boolean }) {
  const group = React.useRef<THREE.Group>(null);
  const shape = React.useMemo(() => {
    const svg = new SVGLoader().parse(`<svg><path d="${MARK_SLAB}" /></svg>`);
    return SVGLoader.createShapes(svg.paths[0]!)[0]!;
  }, []);

  useFrame(() => {
    if (!group.current) return;
    const x = tilt.x;
    const y = markYaw(progress, tilt.y);
    group.current.rotation.x = animate
      ? THREE.MathUtils.lerp(group.current.rotation.x, x, 0.12)
      : x;
    group.current.rotation.y = animate
      ? THREE.MathUtils.lerp(group.current.rotation.y, y, 0.12)
      : y;
  });

  return (
    <group ref={group} rotation={[0.08, -0.35, -0.04]}>
      <group position={[-1.43, 1.43, -0.15]} scale={[0.045, -0.045, 0.045]}>
        <mesh>
          <extrudeGeometry
            args={[
              shape,
              {
                depth: 5,
                bevelEnabled: true,
                bevelSegments: 3,
                bevelSize: 0.7,
                bevelThickness: 0.7,
              },
            ]}
          />
          <meshStandardMaterial color="#24152d" metalness={0.72} roughness={0.24} />
        </mesh>
        <mesh position={[MARK_RULE.x + MARK_RULE.width / 2, MARK_RULE.y + MARK_RULE.height / 2, 6]}>
          <boxGeometry args={[MARK_RULE.width, MARK_RULE.height, 7]} />
          <meshStandardMaterial color="#d88724" metalness={0.86} roughness={0.2} />
        </mesh>
      </group>
    </group>
  );
}

export default function ThreeBrandMarkScene({
  progress,
  tilt,
  reducedMotion,
  intersecting,
  documentVisible,
}: {
  progress: number;
  tilt: Tilt;
  reducedMotion: boolean;
  intersecting: boolean;
  documentVisible: boolean;
}) {
  const animate = !reducedMotion && intersecting && documentVisible;
  return (
    <Canvas
      resize={{ offsetSize: true }}
      camera={{ position: [0, 0, 6.5], fov: 34 }}
      dpr={[1, 1.5]}
      fallback={
        <span className="marketplace-three-mark-canvas-fallback">
          <BrandMark name={platformName()} size={112} />
        </span>
      }
      frameloop={markFrameLoop(reducedMotion, intersecting, documentVisible)}
      gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
    >
      <ambientLight intensity={1.4} />
      <directionalLight position={[-3, 5, 6]} intensity={5.4} color="#fff8ea" />
      <directionalLight position={[4, -2, 3]} intensity={2.2} color="#d88724" />
      <SourcingNetwork animate={animate} />
      <Mark progress={progress} tilt={tilt} animate={animate} />
    </Canvas>
  );
}
