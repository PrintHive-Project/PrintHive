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
  | 'PENDING_UPLOAD'
  | 'ANALYZING'
  | 'ANALYSIS_FAILED'
  | 'READY_FOR_PRINT'
  | 'PRINTING'
  | 'COMPLETED'
  | 'CANCELLED';

export interface BoundingBox {
  x: number; // Breite in mm
  y: number; // Tiefe in mm
  z: number; // Hoehe in mm
}

export interface MeshAnalysisResult {
  isWatertight: boolean;      // Ist das Modell geschlossen / mannigfaltig?
  vertexCount: number;       // Anzahl Eckpunkte
  triangleCount: number;     // Anzahl Dreiecke
  volumeCm3: number;         // Berechnetes Volumen in Kubikzentimetern
  boundingBox: BoundingBox;  // Abmessungen in Millimetern
  warnings: string[];        // Warnungen (z. B. Wandstaerke zu gering)
}

export interface PrintSettings {
  material: 'PLA' | 'PETG' | 'ABS' | 'RESIN';
  layerHeightMm: 0.12 | 0.16 | 0.20 | 0.28;
  infillPercent: number; // z. B. 15, 20, 50, 100
  color: string;
}

export interface OrderDto {
  id: string;
  userId: string;
  fileName: string;
  fileSizeBytes: number;
  s3Key: string;
  status: OrderStatus;
  analysis?: MeshAnalysisResult;
  settings?: PrintSettings;
  priceCalculatedEur?: number;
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
