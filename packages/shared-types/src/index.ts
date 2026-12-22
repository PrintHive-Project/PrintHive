/**
 * PrintHive - Shared TypeScript Interfaces & Data Transfer Objects (DTOs)
 * Dieses Paket synchronisiert Frontend, Backend und 3D-Pipeline.
 */

export type UserRole = 'admin' | 'operator' | 'customer';

export interface UserDto {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export type OrderStatus =
  | 'DRAFT' // Entwurf
  | 'SUBMITTED' // Eingegangen
  | 'PRINTING' // In Druck
  | 'DONE' // Fertig
  | 'REJECTED' // Abgelehnt
  | 'ARCHIVED'; // Archiviert

// Deutsche Anzeigenamen fuer die Auftragsstatus
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  DRAFT: 'Entwurf',
  SUBMITTED: 'Eingegangen',
  PRINTING: 'In Druck',
  DONE: 'Fertig',
  REJECTED: 'Abgelehnt',
  ARCHIVED: 'Archiviert',
};

export interface BoundingBox {
  x: number; // Breite in mm
  y: number; // Tiefe in mm
  z: number; // Hoehe in mm
}

export type CheckStatus = 'PENDING' | 'PASSED' | 'FAILED';

export interface MeshAnalysisResult {
  checkStatus: CheckStatus;  // Ergebnis der Mesh-Pruefung
  // Die folgenden Werte sind null, solange nicht geprueft
  isWatertight: boolean | null;     // Ist das Modell geschlossen / mannigfaltig?
  fitsBuildVolume: boolean | null;  // Passt das Modell in den Bauraum?
  vertexCount: number | null;       // Anzahl Eckpunkte
  triangleCount: number | null;     // Anzahl Dreiecke
  volumeCm3: number | null;         // Berechnetes Volumen in Kubikzentimetern
  boundingBox: BoundingBox | null;  // Abmessungen in Millimetern
  warnings: string[];               // Warnungen (z. B. Wandstaerke zu gering)
  defectEdges: number[][];          // Fehlerhafte Kanten [x1,y1,z1,x2,y2,z2], max. 500
}

// Materialliste laut Entscheidung E15
export type Material = 'PLA' | 'PETG';

export interface PrintSettings {
  material: Material;
  color?: string;
  quantity: number;
  note?: string;
}

export interface OrderDto {
  id: string;
  userId: string;
  fileName: string;
  fileSizeBytes: number;
  status: OrderStatus;
  analysis?: MeshAnalysisResult;
  settings?: PrintSettings;
  rejectReason?: string;
  createdAt: string;
  updatedAt: string;
}

// Erlaubte Statuswechsel durch Betreiber und Admin (/F70/, /F80/).
// Entwurf -> Eingegangen macht nur der Kunde selbst (Absenden, /F50/).
export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  DRAFT: [],
  SUBMITTED: ['PRINTING', 'REJECTED'],
  PRINTING: ['DONE'],
  DONE: ['ARCHIVED'],
  REJECTED: ['ARCHIVED'],
  ARCHIVED: [],
};

export interface OrderHistoryEntry {
  status: OrderStatus;
  note?: string;
  createdAt: string;
}

export interface OrderDetailDto extends OrderDto {
  history: OrderHistoryEntry[]; // aelteste zuerst
}

export interface OperatorOrderDto extends OrderDto {
  customer: Pick<UserDto, 'id' | 'name' | 'email'>;
}

export interface AdminUserDto extends UserDto {
  banned: boolean;
  banReason?: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

// Befristeter Link zur Originaldatei eines Auftrags
export interface DownloadLinkDto {
  url: string;
  expiresAt: string;
}

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}
