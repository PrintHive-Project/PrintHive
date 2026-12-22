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

/** Benutzer aus Sicht des Betreibers (Benutzerverwaltung) */
export interface AdminUserDto extends UserDto {
  emailVerified: boolean;
}

// ---------- Authentifizierung ----------

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
}

/** Antwort auf Registrierung bzw. E-Mail-Änderung: ein Code wurde an `email` geschickt */
export interface VerificationPendingDto {
  email: string;
  codeExpiresAt: string;
}

export interface VerifyEmailRequest {
  email: string;
  code: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

/** Eingeloggte Sitzung. Der Token wird als `Authorization: Bearer <token>` mitgeschickt. */
export interface AuthSessionDto {
  token: string;
  expiresAt: string;
  user: UserDto;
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
  isWatertight: boolean;     // Ist das Modell geschlossen / mannigfaltig?
  fitsBuildVolume: boolean;  // Passt das Modell in den Bauraum?
  vertexCount: number;       // Anzahl Eckpunkte
  triangleCount: number;     // Anzahl Dreiecke
  volumeCm3: number;         // Berechnetes Volumen in Kubikzentimetern
  boundingBox: BoundingBox;  // Abmessungen in Millimetern
  warnings: string[];        // Warnungen (z. B. Wandstaerke zu gering)
}

// Entscheidung offen, siehe Issue #35
export type Material = 'PLA' | 'PETG';

export interface PrintSettings {
  material: Material;
  color: string;
  quantity: number;
  note?: string;
}

export interface OrderDto {
  id: string;
  userId: string;
  fileName: string;
  fileSizeBytes: number;
  fileKey: string;
  status: OrderStatus;
  analysis?: MeshAnalysisResult;
  settings?: PrintSettings;
  rejectReason?: string;
  createdAt: string;
  updatedAt: string;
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
