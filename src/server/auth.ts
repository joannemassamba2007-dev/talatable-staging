import type { Request } from 'express';
import { getDb } from './store.ts';
import type {
  GuestSessionToken,
  Permission,
  PublicStaffMember,
  StaffMember,
} from '../shared/types.ts';
import { hasPermission } from '../shared/domain.ts';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function toPublicStaff(staff: StaffMember): PublicStaffMember {
  return {
    id: staff.id,
    organizationId: staff.organizationId,
    restaurantIds: [...staff.restaurantIds],
    name: staff.name,
    email: staff.email,
    phone: staff.phone,
    role: staff.role,
    permissions: [...staff.permissions],
    stationIds: staff.stationIds ? [...staff.stationIds] : undefined,
    active: staff.active,
  };
}

function readBearerToken(req: Request, headerName = 'authorization'): string | null {
  const raw = req.headers[headerName];
  if (typeof raw === 'string' && raw.startsWith('Bearer ')) {
    return raw.slice(7).trim();
  }
  const alt = req.headers['x-staff-token'];
  if (headerName === 'authorization' && typeof alt === 'string' && alt.trim()) {
    return alt.trim();
  }
  return null;
}

export function authenticateStaff(req: Request): StaffMember {
  const token = readBearerToken(req, 'authorization');
  if (!token) {
    throw new HttpError(401, 'Authentification requise.');
  }
  const db = getDb();
  const session = db.staffTokens.find((t) => t.token === token);
  if (!session || new Date(session.expiresAt).getTime() < Date.now()) {
    throw new HttpError(401, 'Session expirée ou invalide.');
  }
  const staff = db.staff.find((s) => s.id === session.staffId && s.active);
  if (!staff) {
    throw new HttpError(403, 'Compte désactivé ou introuvable.');
  }
  return staff;
}

export function requirePermission(
  staff: StaffMember,
  permission: Permission,
  restaurantId?: string
): void {
  if (restaurantId) {
    const canAccessRestaurant =
      staff.role === 'super_admin' || staff.restaurantIds.includes(restaurantId);
    if (!canAccessRestaurant) {
      throw new HttpError(
        403,
        'Accès refusé : cet établissement est hors de votre périmètre.'
      );
    }
  }
  if (!hasPermission(staff.permissions, permission)) {
    throw new HttpError(
      403,
      `Permission insuffisante (${permission}) pour effectuer cette action.`
    );
  }
}

export function authenticateGuest(req: Request): GuestSessionToken {
  const headerVal = req.headers['x-guest-token'];
  const token = typeof headerVal === 'string' ? headerVal.trim() : '';
  if (!token) {
    throw new HttpError(401, 'Jeton de table manquant. Veuillez scanner le QR code.');
  }
  const db = getDb();
  const guest = db.guestTokens.find((g) => g.token === token);
  if (!guest || new Date(guest.expiresAt).getTime() < Date.now()) {
    throw new HttpError(401, 'Session invité expirée. Veuillez rescanner le QR code.');
  }
  const restaurant = db.restaurants.find((r) => r.id === guest.restaurantId);
  if (!restaurant || restaurant.status !== 'active') {
    throw new HttpError(403, 'Ce restaurant n’accepte pas de commande actuellement.');
  }
  return guest;
}
