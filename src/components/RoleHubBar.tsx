import React, { useState } from 'react';
import { Lock, LogOut, X } from 'lucide-react';
import type { PublicStaffMember } from '../shared/types';

export type WorkspaceMode =
  | 'guest'
  | 'waiter'
  | 'kitchen'
  | 'cashier'
  | 'admin'
  | 'super_admin';

interface RoleHubBarProps {
  activeMode: WorkspaceMode;
  onSelectMode: (mode: WorkspaceMode) => void;
  staffUser: PublicStaffMember | null;
  activeRestaurantId: string;
  onChangeRestaurant: (rid: string) => void;
  onLogin: (email: string, password: string) => Promise<void>;
  onLogout: () => void;
}

const WORKSPACES: { id: WorkspaceMode; label: string }[] = [
  { id: 'guest', label: 'Client QR' },
  { id: 'waiter', label: 'Serveur' },
  { id: 'kitchen', label: 'Cuisine' },
  { id: 'cashier', label: 'Caisse' },
  { id: 'admin', label: 'Admin' },
  { id: 'super_admin', label: 'Super Admin' },
];

export function RoleHubBar({
  activeMode,
  onSelectMode,
  staffUser,
  activeRestaurantId,
  onChangeRestaurant,
  onLogin,
  onLogout,
}: RoleHubBarProps) {
  const [showLogin, setShowLogin] = useState(false);
  const [email, setEmail] = useState('admin@brazzagrill.cg');
  const [password, setPassword] = useState('TalaDemo2026!');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await onLogin(email.trim(), password);
      setShowLogin(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec de connexion');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="print-hide border-b border-black/8 bg-white">
        <div className="mx-auto flex h-11 max-w-7xl items-center justify-between gap-3 px-3 sm:px-5">
          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[#111111] font-display text-xs font-extrabold text-white">
              T
            </span>
            <span className="hidden font-display text-sm font-extrabold tracking-tight text-[#111111] sm:inline whitespace-nowrap">
              TalaTable
            </span>
          </div>

          <nav className="no-scrollbar flex items-center gap-1 overflow-x-auto" aria-label="Changer d’espace">
            {WORKSPACES.map((w) => {
              const active = activeMode === w.id;
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => onSelectMode(w.id)}
                  className={`h-7 shrink-0 rounded-lg px-2.5 text-xs font-semibold transition whitespace-nowrap ${
                    active
                      ? 'bg-[#111111] text-white'
                      : 'text-[#52525B] hover:bg-black/[0.05] hover:text-[#111111]'
                  }`}
                >
                  {w.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {activeMode === 'admin' && (
              <select
                aria-label="Restaurant actif"
                value={activeRestaurantId}
                onChange={(e) => onChangeRestaurant(e.target.value)}
                className="hidden h-7 rounded-lg border border-black/10 bg-[#F8F8F7] px-2 text-xs font-medium text-[#111111] md:block"
              >
                <option value="rest-brazza">Le Brazza Grill</option>
                <option value="rest-poto">Terrazza Poto-Poto</option>
              </select>
            )}

            {staffUser && activeMode !== 'guest' ? (
              <button
                type="button"
                onClick={onLogout}
                title={`Déconnecter ${staffUser.name}`}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-black/10 px-2 text-xs font-semibold text-[#52525B] hover:bg-black/[0.04] hover:text-[#111111] whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden lg:inline">{staffUser.name.split(' ')[0]}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowLogin(true)}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-black/10 px-2.5 text-xs font-semibold text-[#111111] hover:bg-black/[0.04] whitespace-nowrap"
              >
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span className="hidden sm:inline">Connexion</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {showLogin && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleSubmit} className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold text-[#111111]">Connexion employé</h2>
              <button type="button" onClick={() => setShowLogin(false)} className="rounded-full p-1.5 hover:bg-black/5">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#6B6B6B]">
              Authentification réelle côté serveur (bcrypt + jeton de session).
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-semibold text-[#52525B]">Email professionnel</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 h-11 w-full rounded-xl border border-black/10 px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#52525B]">Mot de passe</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 h-11 w-full rounded-xl border border-black/10 px-3 text-sm"
                />
              </div>
              {error && (
                <p className="rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={loading}
                className="h-11 w-full rounded-xl bg-[#111111] text-sm font-semibold text-white hover:bg-black/85 disabled:opacity-60"
              >
                {loading ? 'Vérification…' : 'Se connecter'}
              </button>
              <p className="text-[11px] leading-relaxed text-[#6B6B6B]">
                Comptes de démonstration (mdp <span className="font-mono font-semibold text-[#111111]">TalaDemo2026!</span>) : admin@brazzagrill.cg, serveur@brazzagrill.cg, cuisine@brazzagrill.cg, caisse@brazzagrill.cg, super@talatable.cg
              </p>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
