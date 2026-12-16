import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Globe, Layers, ShieldCheck, Sparkles, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../lib/api';
import { Globe3D } from '../components/three/Globe3D';
import type { AiMode, AuthUser, RegionItem } from '../types';

const TICKER_ITEMS = [
  'CLOUDFLARE · NOV 18 2025 · FL2 FEATURE-FILE OVERFLOW · 346m',
  'AWS US-EAST-1 · OCT 19 2025 · DYNAMODB DNS ENACTOR RACE · 872m',
  'CLOUDFLARE · DEC 05 2025 · RSC WAF KILLSWITCH REGRESSION · 25m',
  'CROWDSTRIKE · JUL 19 2024 · CHANNEL FILE 291 SCHEMA MISMATCH · 78m',
  'FASTLY · JUN 08 2021 · LATENT VCL EDGE BUG · 49m',
  'GITHUB · OCT 21 2018 · 43s MYSQL SPLIT-BRAIN FAILOVER · 1451m',
];

export function LoginPage() {
  const { demoLogin, completeAuth, user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('admin@sentinelops.dev');
  const [password, setPassword] = useState('SentinelOps#2026');
  const [fullName, setFullName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [loading, setLoading] = useState(false);
  const [demoRole, setDemoRole] = useState<string | null>(null);
  const [regions, setRegions] = useState<RegionItem[]>([]);

  useEffect(() => {
    api
      .get<{ regions: RegionItem[] }>('/api/v1/public/regions')
      .then((d) => setRegions(d.regions))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (user) navigate('/', { replace: true });
  }, [user, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await api.post<{ user: AuthUser; token?: string; aiMode: AiMode }>('/api/v1/auth/login', { email, password });
        completeAuth(res.user, res.token, res.aiMode);
        toast({ kind: 'success', title: 'Welcome back to SentinelOps' });
      } else {
        const res = await api.post<{ user: AuthUser; token?: string; aiMode: AiMode }>('/api/v1/auth/register', {
          email,
          password,
          name: fullName,
          workspaceName,
        });
        completeAuth(res.user, res.token, res.aiMode);
        toast({ kind: 'success', title: 'Workspace provisioned', description: workspaceName });
      }
      navigate('/');
    } catch (err) {
      toast({ kind: 'error', title: 'Authentication failed', description: (err as Error).message });
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async (role: 'admin' | 'oncall' | 'viewer') => {
    setDemoRole(role);
    try {
      await demoLogin(role);
      toast({ kind: 'success', title: `Entered War Room as ${role.toUpperCase()}` });
      navigate('/');
    } catch (err) {
      toast({ kind: 'error', title: 'Demo login failed', description: (err as Error).message });
    } finally {
      setDemoRole(null);
    }
  };

  return (
    <div className="min-h-screen bg-mocha-950 text-[#F6EDE2] flex flex-col relative overflow-hidden">
      {/* Ambient warm spotlight */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 62% 62% at 32% 46%, rgba(212, 106, 40, 0.16), transparent 65%), radial-gradient(ellipse 48% 48% at 72% 18%, rgba(229, 197, 133, 0.11), transparent 60%)',
        }}
      />

      {/* Top minimal chrome */}
      <header className="relative z-10 px-6 lg:px-12 h-16 flex items-center justify-between border-b border-mocha-700/60">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-gold-200 via-gold-400 to-burnt-600 flex items-center justify-center shadow-gold">
            <ShieldCheck className="w-5 h-5 text-mocha-950" strokeWidth={2.4} />
          </div>
          <div>
            <span className="text-lg font-bold tracking-tight text-[#F6EDE2]">SentinelOps</span>
            <span className="hidden sm:inline-block ml-2.5 text-[10px] font-mono uppercase tracking-[0.18em] px-2 py-0.5 rounded-full border border-gold-300/35 text-gold-300 bg-gold-300/10">
              AI Reliability OS
            </span>
          </div>
        </div>
        <Link
          to="/status"
          className="inline-flex items-center gap-2 text-xs font-medium text-[#C8B5A2] hover:text-gold-300 transition-colors px-3 py-1.5 rounded-lg border border-mocha-700 hover:border-gold-300/40"
        >
          <Globe className="w-3.5 h-3.5 text-burnt-400" />
          Live Public Status
        </Link>
      </header>

      {/* Main immersive split */}
      <div className="relative z-10 flex-1 grid lg:grid-cols-12 items-center max-w-[1440px] w-full mx-auto px-6 lg:px-12 py-4 gap-8">
        {/* Left: Editorial Headline + Interactive 3D Globe */}
        <div className="lg:col-span-7 flex flex-col justify-between gap-3">
          <div className="space-y-3 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-burnt-500/12 border border-burnt-500/35 text-[11px] font-mono text-burnt-300">
              <span className="w-1.5 h-1.5 rounded-full bg-burnt-400 animate-pulseDot" />
              REAL-WORLD OUTAGE BENCHMARKS · 2017–2025 · 8 GLOBAL REGIONS
            </div>
            <h1 className="text-4xl sm:text-5xl xl:text-[54px] font-serif font-medium leading-[1.02] tracking-tight text-[#F8F0E6]">
              Command global outages before customers feel the{' '}
              <span className="italic gold-text">cascade.</span>
            </h1>
            <p className="text-sm text-[#C8B5A2] leading-relaxed max-w-xl">
              Autonomous incident command, 3D dependency blast-radius mapping, and tiered{' '}
              <span className="text-gold-200 font-medium">GPT-5.6 Luna · Terra · Sol</span> reasoning — grounded in
              verified public postmortems from Cloudflare, AWS, CrowdStrike, Fastly, and GitHub.
            </p>
          </div>

          {/* Interactive 3D Globe Showcase */}
          <div className="relative h-[280px] sm:h-[340px] w-full">
            <Globe3D regions={regions} showLabels interactive />
            <div className="pointer-events-none absolute top-3 left-0 px-3 py-1.5 rounded-xl bg-mocha-900/85 border border-mocha-700/80 backdrop-blur-md text-[10.5px] font-mono text-[#C8B5A2] flex items-center gap-3">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#F06449]" /> us-east-1 outage
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-burnt-400" /> EU degraded
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-gold-300" /> APAC healthy
              </span>
            </div>
            <div className="pointer-events-none absolute bottom-2 right-2 text-[10px] font-mono text-[#8E7966]">
              Drag globe to inspect 8 cloud regions →
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 max-w-2xl">
            {[
              { label: 'Tiered AI Engine', value: 'Luna · Terra · Sol', icon: Sparkles },
              { label: 'Verified Dataset', value: '10 Real Outages', icon: Layers },
              { label: 'Key Isolation', value: 'Zero-Persist RAM', icon: Lock },
            ].map((item) => (
              <div key={item.label} className="p-3 rounded-xl bg-mocha-900/75 border border-mocha-700/70">
                <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-gold-300/80">
                  <item.icon className="w-3 h-3" />
                  {item.label}
                </div>
                <div className="text-xs sm:text-sm font-semibold text-[#F6EDE2] mt-1">{item.value}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Luxury Auth Card */}
        <div className="lg:col-span-5 flex justify-center lg:justify-end">
          <div className="w-full max-w-[420px] rounded-2xl bg-mocha-900/90 backdrop-blur-xl border border-gold-300/20 p-6 sm:p-7 shadow-luxe space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-[#F8F0E6]">
                  {mode === 'login' ? 'Enter War Room' : 'Create Workspace'}
                </h2>
                <p className="text-xs text-[#C8B5A2] mt-0.5">
                  {mode === 'login' ? 'Sign in to Aurelia Cloud Ops' : 'Provision an isolated SRE tenant'}
                </p>
              </div>
              <div className="text-right">
                <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-md bg-sage-400/12 text-sage-300 border border-sage-400/30">
                  scrypt · RBAC
                </span>
              </div>
            </div>

            {/* 1-click RBAC demo */}
            <div className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-gold-300/80">
                Instant Demo Access
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { role: 'admin', label: 'Admin', sub: 'Full access' },
                    { role: 'oncall', label: 'On-Call', sub: 'Commander' },
                    { role: 'viewer', label: 'Viewer', sub: 'Read-only' },
                  ] as const
                ).map((r) => (
                  <button
                    key={r.role}
                    type="button"
                    disabled={demoRole !== null}
                    onClick={() => handleDemo(r.role)}
                    className="p-2.5 rounded-xl bg-mocha-950/90 border border-mocha-700 hover:border-gold-300/55 hover:bg-mocha-800 text-left transition-all group"
                  >
                    <div className="text-xs font-semibold text-[#F6EDE2] group-hover:text-gold-200 flex items-center justify-between">
                      {r.label}
                      <ArrowRight className="w-3 h-3 opacity-45 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all" />
                    </div>
                    <div className="text-[10px] text-[#8E7966] mt-0.5">{demoRole === r.role ? 'Entering…' : r.sub}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="relative flex items-center">
              <div className="flex-1 border-t border-mocha-700" />
              <span className="px-3 text-[10px] font-mono uppercase tracking-widest text-[#8E7966]">or credentials</span>
              <div className="flex-1 border-t border-mocha-700" />
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === 'register' ? (
                <>
                  <div>
                    <label className="text-[10.5px] font-semibold uppercase tracking-wider text-[#C8B5A2] block mb-1">Full Name</label>
                    <input
                      className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-mocha-950 border border-mocha-700 text-[#F6EDE2] placeholder:text-[#6E523F] focus:outline-none focus:border-gold-300/70"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Ananya Sharma"
                    />
                  </div>
                  <div>
                    <label className="text-[10.5px] font-semibold uppercase tracking-wider text-[#C8B5A2] block mb-1">Workspace Name</label>
                    <input
                      className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-mocha-950 border border-mocha-700 text-[#F6EDE2] placeholder:text-[#6E523F] focus:outline-none focus:border-gold-300/70"
                      required
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      placeholder="Nimbus Platform"
                    />
                  </div>
                </>
              ) : null}

              <div>
                <label className="text-[10.5px] font-semibold uppercase tracking-wider text-[#C8B5A2] block mb-1">Email</label>
                <input
                  type="email"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-mocha-950 border border-mocha-700 text-[#F6EDE2] placeholder:text-[#6E523F] focus:outline-none focus:border-gold-300/70"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div>
                <label className="text-[10.5px] font-semibold uppercase tracking-wider text-[#C8B5A2] block mb-1">Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-mocha-950 border border-mocha-700 text-[#F6EDE2] placeholder:text-[#6E523F] focus:outline-none focus:border-gold-300/70"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              <button type="submit" disabled={loading} className="btn-primary w-full py-2.5 text-sm">
                {loading ? 'Authenticating…' : mode === 'login' ? 'Sign In to Command Center' : 'Provision Workspace'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="text-center text-xs text-[#C8B5A2]">
              {mode === 'login' ? (
                <>
                  New team?{' '}
                  <button
                    onClick={() => {
                      setMode('register');
                      setEmail('');
                      setPassword('');
                    }}
                    className="text-gold-300 hover:underline font-medium"
                  >
                    Create a workspace
                  </button>
                </>
              ) : (
                <>
                  Already registered?{' '}
                  <button
                    onClick={() => {
                      setMode('login');
                      setEmail('admin@sentinelops.dev');
                      setPassword('SentinelOps#2026');
                    }}
                    className="text-gold-300 hover:underline font-medium"
                  >
                    Sign in
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom real-world outage ticker */}
      <footer className="relative z-10 border-t border-mocha-700/70 bg-mocha-900/70 py-2.5 overflow-hidden">
        <div className="flex whitespace-nowrap animate-marquee gap-10 text-[10.5px] font-mono text-[#C8B5A2]/80">
          {[...TICKER_ITEMS, ...TICKER_ITEMS].map((item, i) => (
            <span key={i} className="inline-flex items-center gap-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-gold-300/70" />
              {item}
            </span>
          ))}
        </div>
      </footer>
    </div>
  );
}
