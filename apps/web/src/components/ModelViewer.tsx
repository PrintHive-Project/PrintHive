'use client';

import { Component, useEffect, useState, type ReactNode } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { Box3, BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, Vector3 } from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import type { DownloadLinkDto } from '@printhive/shared-types';
import { api } from '@/lib/api';

interface Props {
  orderId: string;
  fileName: string;
  defectEdges: number[][];
}

interface Model {
  parts: BufferGeometry[];
  edges: BufferGeometry;
  offset: [number, number, number];
  radius: number;
}

async function loadModel({ orderId, fileName, defectEdges }: Props): Promise<Model> {
  const { url } = await api<DownloadLinkDto>(`/orders/${encodeURIComponent(orderId)}/download`);
  const response = await fetch(url);
  if (!response.ok) throw new Error('Download fehlgeschlagen');

  let parts: BufferGeometry[];
  if (fileName.toLowerCase().endsWith('.obj')) {
    parts = [];
    new OBJLoader().parse(await response.text()).traverse((child) => {
      if (child instanceof Mesh) parts.push(child.geometry as BufferGeometry);
    });
  } else {
    parts = [new STLLoader().parse(await response.arrayBuffer())];
  }

  const box = new Box3();
  for (const part of parts) {
    part.computeVertexNormals();
    part.computeBoundingBox();
    if (part.boundingBox) box.union(part.boundingBox);
  }
  if (box.isEmpty()) throw new Error('Keine Flächen');

  // Kanten haben dieselben Koordinaten wie die Datei
  const edges = new BufferGeometry();
  edges.setAttribute('position', new Float32BufferAttribute(defectEdges.flat(), 3));

  const center = box.getCenter(new Vector3());
  return {
    parts,
    edges,
    offset: [-center.x, -center.y, -center.z],
    radius: box.getSize(new Vector3()).length() / 2 || 1,
  };
}

function hasWebGl(): boolean {
  return Boolean(document.createElement('canvas').getContext('webgl2'));
}

const unavailable = <p>Die 3D-Ansicht ist nicht verfügbar.</p>;

class Fallback extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? unavailable : this.props.children;
  }
}

export default function ModelViewer(props: Props) {
  const { orderId, fileName } = props;
  const [webGl] = useState(hasWebGl);
  const [model, setModel] = useState<Model | 'failed'>();
  // Als Text, damit ein Neuladen mit gleichen Daten das Modell nicht neu holt
  const edgeKey = JSON.stringify(props.defectEdges);

  useEffect(() => {
    if (!webGl) return;
    let active = true;
    let loaded: Model | undefined;
    const release = () => {
      loaded?.parts.forEach((part) => part.dispose());
      loaded?.edges.dispose();
    };
    loadModel({ orderId, fileName, defectEdges: JSON.parse(edgeKey) as number[][] }).then(
      (result) => {
        loaded = result;
        if (active) setModel(result);
        else release();
      },
      () => active && setModel('failed')
    );
    return () => {
      active = false;
      release();
    };
  }, [webGl, orderId, fileName, edgeKey]);

  if (!webGl || model === 'failed') return unavailable;
  if (!model) return <p role="status">3D-Modell wird geladen ...</p>;

  const { radius } = model;
  return (
    <Fallback>
      <div className="viewer" role="img" aria-label={`3D-Ansicht von ${fileName}`}>
        <Canvas
          camera={{
            up: [0, 0, 1],
            position: [radius * 1.6, -radius * 2.2, radius * 1.5],
            near: radius / 100,
            far: radius * 100,
          }}
        >
          <ambientLight intensity={1} />
          <directionalLight position={[1, -2, 3]} intensity={2} />
          <directionalLight position={[-2, 1, -1]} intensity={0.8} />
          <group position={model.offset}>
            {model.parts.map((part) => (
              <mesh key={part.uuid} geometry={part}>
                <meshStandardMaterial color="#9CA3AF" flatShading side={DoubleSide} />
              </mesh>
            ))}
            {/* ohne Tiefentest, damit man die Fehler auch durch das Modell sieht */}
            <lineSegments geometry={model.edges} renderOrder={1}>
              <lineBasicMaterial color="#DC2626" depthTest={false} transparent />
            </lineSegments>
          </group>
          <OrbitControls />
        </Canvas>
      </div>
    </Fallback>
  );
}
