// Selbst erzeugte Koerper mit bekanntem Volumen (Flaechen zeigen nach aussen)
export type Point = [number, number, number];
export type Triangle = [Point, Point, Point];

function quad(a: Point, b: Point, c: Point, d: Point): Triangle[] {
  return [
    [a, b, c],
    [a, c, d],
  ];
}

export function box(x: number, y: number, z: number, at: Point = [0, 0, 0]): Triangle[] {
  const p = (i: number, j: number, k: number): Point => [at[0] + i * x, at[1] + j * y, at[2] + k * z];
  return [
    ...quad(p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)),
    ...quad(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)),
    ...quad(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)),
    ...quad(p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)),
    ...quad(p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)),
    ...quad(p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)),
  ];
}

export function flip(triangles: Triangle[]): Triangle[] {
  return triangles.map(([a, b, c]) => [a, c, b]);
}

export function torus(major: number, minor: number, n: number, m: number): Triangle[] {
  const p = (i: number, j: number): Point => {
    const u = ((i % n) / n) * 2 * Math.PI;
    const v = ((j % m) / m) * 2 * Math.PI;
    const ring = major + minor * Math.cos(v);
    return [ring * Math.cos(u), ring * Math.sin(u), minor * Math.sin(v)];
  };
  const triangles: Triangle[] = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < m; j += 1) {
      triangles.push(...quad(p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)));
    }
  }
  return triangles;
}

export function sphere(radius: number, n: number, m: number): Triangle[] {
  const p = (i: number, j: number): Point => {
    if (j === 0) return [0, 0, -radius];
    if (j === m) return [0, 0, radius];
    const u = ((i % n) / n) * 2 * Math.PI;
    const v = (j / m) * Math.PI - Math.PI / 2;
    return [radius * Math.cos(v) * Math.cos(u), radius * Math.cos(v) * Math.sin(u), radius * Math.sin(v)];
  };
  const triangles: Triangle[] = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < m; j += 1) {
      if (j > 0) triangles.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)]);
      if (j < m - 1) triangles.push([p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
    }
  }
  return triangles;
}

// Quadratisches Rohr: Wuerfel mit durchgehendem Loch
export function tube(outer: number, inner: number, height: number): Triangle[] {
  const ring = (size: number, z: number): Point[] => {
    const low = (outer - size) / 2;
    const high = low + size;
    return [
      [low, low, z],
      [high, low, z],
      [high, high, z],
      [low, high, z],
    ];
  };
  const [ob, ot, ib, it] = [ring(outer, 0), ring(outer, height), ring(inner, 0), ring(inner, height)];
  const triangles: Triangle[] = [];
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    triangles.push(
      ...quad(ob[i], ob[j], ot[j], ot[i]),
      ...quad(ib[j], ib[i], it[i], it[j]),
      ...quad(ot[i], ot[j], it[j], it[i]),
      ...quad(ob[j], ob[i], ib[i], ib[j]),
    );
  }
  return triangles;
}

// Keil: Prisma ueber einem rechtwinkligen Dreieck, angle = Winkel an der Schneide
export function wedge(length: number, angle: number, width: number): Triangle[] {
  const height = length * Math.tan((angle * Math.PI) / 180);
  const [a, b, c]: Point[] = [[0, 0, 0], [length, 0, 0], [length, 0, height]];
  const [d, e, f]: Point[] = [[0, width, 0], [length, width, 0], [length, width, height]];
  return [[a, b, c], [d, f, e], ...quad(a, d, e, b), ...quad(b, e, f, c), ...quad(c, f, d, a)];
}

export function binaryStlOf(triangles: Triangle[]): Buffer {
  const buffer = Buffer.alloc(84 + 50 * triangles.length);
  buffer.writeUInt32LE(triangles.length, 80);
  triangles.forEach((triangle, i) => {
    triangle.flat().forEach((value, k) => buffer.writeFloatLE(value, 84 + i * 50 + 12 + k * 4));
  });
  return buffer;
}

export function asciiStlOf(triangles: Triangle[], separator = '\n'): Buffer {
  const facets = triangles.map((triangle) =>
    [
      'facet normal 0 0 0',
      'outer loop',
      ...triangle.map((point) => `vertex ${point.join(' ')}`),
      'endloop',
      'endfacet',
    ].join(separator),
  );
  return Buffer.from(['solid test', ...facets, 'endsolid test', ''].join(separator));
}

export function objOf(triangles: Triangle[]): Buffer {
  const lines = triangles.flatMap((triangle) => [
    ...triangle.map((point) => `v ${point.join(' ')}`),
    'f -3 -2 -1',
  ]);
  return Buffer.from(lines.join('\n'));
}
