import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, AlertTriangle } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import type { AuthSessionResponse } from '../shared/types.ts';

interface AuthGateProps {
  session: AuthSessionResponse;
  onAuthenticated: () => void;
}

export function AuthGate({ session, onAuthenticated }: AuthGateProps) {
  const isSetup = session.setupRequired;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (isSetup && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      if (isSetup) {
        await api.setupChairman(username, password);
      } else {
        await api.login(username, password);
      }
      onAuthenticated();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach the boardroom server.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-6 py-12">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            {isSetup ? <ShieldCheck className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              AI Corporate Boardroom
            </h1>
            <p className="text-xs text-slate-500">
              {isSetup ? 'First-run Chairman setup · Preview mode' : 'Private Chairman access · Single-tenant'}
            </p>
          </div>
        </div>

        {session.httpsRequiredWarning && (
          <div className="mb-5 p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">HTTPS Required in Production</p>
              <p className="mt-0.5 text-amber-800">
                Production deployments must terminate TLS at a reverse proxy before accepting Chairman logins.
              </p>
            </div>
          </div>
        )}

        {isSetup ? (
          <div className="mb-5 p-3.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 leading-relaxed">
            No environment Chairman credentials are set yet. Create your private Chairman username and password below (minimum 10 characters). For self-hosted VPS production, set <span className="font-mono-tabular font-medium">CHAIRMAN_USERNAME</span>, <span className="font-mono-tabular font-medium">CHAIRMAN_PASSWORD</span>, and <span className="font-mono-tabular font-medium">SESSION_SECRET</span> in your server environment.
          </div>
        ) : (
          <p className="mb-5 text-sm text-slate-600 leading-relaxed">
            Sign in with your Chairman credentials to access executive deliberations, minutes, and governance approvals.
          </p>
        )}

        {error && (
          <div className="mb-4 p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="chairman-username" className="block text-xs font-medium text-slate-700 mb-1.5">
              Chairman Username
            </label>
            <input
              id="chairman-username"
              type="text"
              autoComplete="username"
              required
              minLength={3}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. chairman"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>

          <div>
            <label htmlFor="chairman-password" className="block text-xs font-medium text-slate-700 mb-1.5">
              Password
            </label>
            <input
              id="chairman-password"
              type="password"
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              required
              minLength={isSetup ? 10 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isSetup ? 'Minimum 10 characters' : 'Enter Chairman password'}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>

          {isSetup && (
            <div>
              <label htmlFor="chairman-confirm" className="block text-xs font-medium text-slate-700 mb-1.5">
                Confirm Password
              </label>
              <input
                id="chairman-confirm"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            {submitting
              ? isSetup
                ? 'Creating Chairman Access...'
                : 'Verifying Session...'
              : isSetup
                ? 'Claim Chairman Account'
                : 'Sign In to Boardroom'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <span>Session cookie: HTTP-only signed</span>
          <span>Text-only MVP</span>
        </div>
      </div>
    </div>
  );
}
