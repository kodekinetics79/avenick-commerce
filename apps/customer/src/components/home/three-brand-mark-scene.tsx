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
      <group position={[-1.76, 1.76, -0.15]} scale={[0.055, -0.055, 0.055]}>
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
      <Mark progress={progress} tilt={tilt} animate={animate} />
    </Canvas>
  );
}
