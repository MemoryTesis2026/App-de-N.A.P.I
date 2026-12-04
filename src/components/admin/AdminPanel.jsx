import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../utils/apiClient';
import { useTheme } from '../../context/ThemeContext';
import { ThemeToggleCircle } from '../common/ThemeToggleCircle';
import { ProjectUploadSection } from './ProjectUploadSection';
import { ProjectDetailModal } from '../student/ProjectDetailModal';
import napiLogo from '../../assets/napi-logo.png';
import {
  LogOut,
  Sparkles,
  BarChart3,
  Upload,
  ClipboardList,
  Layers,
  Key,
  FileText,
  Clock,
  MessageSquare
} from 'lucide-react';

/* ─── AppBar (Header institucional con Circulito de cambio Blanco/Negro) ─── */
const AppBar = ({ user, onLogout }) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <div className={`sticky top-0 z-30 flex items-center justify-between px-4 py-2.5 border-b shrink-0 transition-colors ${
      isDark ? 'bg-[#0f172a] border-slate-800' : 'bg-[#0f2942] border-[#163a5c]'
    }`}>
      <div className="flex items-center gap-2.5">
        <div className="bg-white p-1 rounded-xl border border-slate-200 shadow-sm shrink-0">
          <img src={napiLogo} alt="NAPI" className="w-7 h-5 object-contain" />
        </div>
        <div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-black text-white tracking-wide">N.A.P.I</span>
            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-blue-600 text-white">
              {user.role === 'admin' ? 'Admin CRAI' : 'Docente'}
            </span>
          </div>
          <p className="text-[10px] text-blue-200 truncate max-w-[150px] font-medium">
            {user.name || 'Docente INACAP'}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <ThemeToggleCircle size="sm" />

        <button
          type="button"
          onClick={onLogout}
          title="Cerrar sesión"
          className="p-1.5 text-slate-300 hover:text-white rounded-lg transition-colors"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

/* ─── Bottom Tab Bar (con pb-4 y safe-area-inset-bottom para no cortarse) ─── */
const TAB_ITEMS = [
  { id: 'dashboard', icon: BarChart3,     label: 'Panel' },
  { id: 'upload',    icon: Upload,        label: 'Subir' },
  { id: 'projects',  icon: ClipboardList, label: 'Repositorio' },
];

const BottomBar = ({ activeTab, setActiveTab }) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <div
      style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      className={`sticky bottom-0 z-30 flex border-t shadow-md shrink-0 pt-2 pb-4 px-2 transition-colors ${
        isDark ? 'bg-[#0f172a] border-slate-800' : 'bg-white border-slate-200'
      }`}
    >
      {TAB_ITEMS.map(({ id, icon: Icon, label }) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`flex-1 flex flex-col items-center py-1.5 gap-1 text-[10px] font-bold transition-all rounded-xl ${
              isActive
                ? (isDark ? 'text-blue-400 bg-slate-800/60' : 'text-[#0f2942] bg-slate-100/80')
                : (isDark ? 'text-slate-500 hover:text-slate-300' : 'text-slate-400 hover:text-slate-700')
            }`}
          >
            <Icon className={`w-4.5 h-4.5 ${isActive ? 'stroke-current' : ''}`} />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
};

/* ─── Dashboard Tab: Panel General de Control (100% dinámico con Supabase) ─── */
const DashboardTab = ({ projects, user }) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const isAdmin = user?.role === 'admin';
  const [pendingRequests, setPendingRequests] = useState(0);
  const [napiQueries, setNapiQueries] = useState(0);

  // Métricas exclusivas del Administrador CRAI (en vivo desde Supabase)
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    const headers = user?.accessToken ? { Authorization: `Bearer ${user.accessToken}` } : {};

    Promise.all([
      apiFetch('/api/access-requests', { headers })
        .then(async (res) => {
          if (!res.ok || cancelled) return;
          const data = await res.json();
          const list = Array.isArray(data) ? data : (data?.requests || data?.access_requests || data?.data || []);
          const pending = Array.isArray(list)
            ? list.filter(r => ['pendiente', 'pending'].includes(String(r.status || r.estado || 'pendiente').toLowerCase())).length
            : 0;
          if (!cancelled) setPendingRequests(pending);
        })
        .catch(() => {}),
      apiFetch('/api/metrics/summary', { headers })
        .then(async (res) => {
          if (!res.ok || cancelled) return;
          const m = await res.json();
          const s = m?.summary || m?.metrics || m || {};
          const q = Number(s.napi_queries ?? s.napiQueries ?? s.chat_queries ?? s.consultas_napi ?? s.total_queries ?? s.queries ?? s.consultas ?? 0);
          if (!cancelled) setNapiQueries(Number.isFinite(q) ? q : 0);
        })
        .catch(() => {})
    ]);
    return () => { cancelled = true; };
  }, [isAdmin, user?.accessToken]);

  // Conteo real por carreras desde los proyectos cargados en Supabase
  const careerCounts = projects.reduce((acc, p) => {
    const careerName = (p.career || '').trim();
    if (careerName) {
      acc[careerName] = (acc[careerName] || 0) + 1;
    }
    return acc;
  }, {});

  const careersList = Object.entries(careerCounts).sort((a, b) => b[1] - a[1]);
  const maxCareerCount = careersList.length > 0 ? Math.max(...careersList.map(([, c]) => c), 1) : 1;

  return (
    <div className={`p-4 space-y-4 pb-12 transition-colors ${
      isDark ? 'text-slate-100' : 'text-[#0f2942]'
    }`}>
      {/* Título de la sección */}
      <div>
        <h2 className="text-base font-black tracking-tight leading-snug">
          Panel General de Control
        </h2>
        <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          N.A.P.I · Gestión Académica INACAP Sede Maipú
        </p>
      </div>

      {/* Grid de KPIs conectados en vivo con GET /api/projects */}
      <div className="grid grid-cols-2 gap-2.5">
        {/* KPI 1: PROYECTOS ARCHIVADOS */}
        <div className={`p-3.5 rounded-2xl border transition-colors ${
          isDark ? 'bg-[#131f33] border-slate-800' : 'bg-white border-slate-200 shadow-sm'
        }`}>
          <p className="text-[9px] font-black uppercase tracking-wider text-slate-400">
            PROYECTOS ARCHIVADOS
          </p>
          <p className="text-2xl font-black mt-1 leading-none">
            {projects.length}
          </p>
          <p className="text-[10px] text-blue-500 font-semibold mt-1">
            {projects.length === 0 ? 'Sin proyectos aún' : '↑ Activos en Sede Maipú'}
          </p>
        </div>

        {/* KPI 2: CARRERAS REPRESENTADAS */}
        <div className={`p-3.5 rounded-2xl border transition-colors ${
          isDark ? 'bg-[#131f33] border-slate-800' : 'bg-white border-slate-200 shadow-sm'
        }`}>
          <p className="text-[9px] font-black uppercase tracking-wider text-slate-400">
            CARRERAS REPRESENTADAS
          </p>
          <div className="flex items-baseline gap-1 mt-1">
            <p className="text-2xl font-black leading-none">
              {careersList.length}
            </p>
            <span className="text-[10px] font-bold text-slate-400">/ 38</span>
          </div>
          <p className={`text-[10px] truncate mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {careersList.length === 0
              ? 'Sin proyectos archivados aún'
              : careersList.map(([c]) => c).join(', ')}
          </p>
        </div>

        {isAdmin && (
          <>
            {/* KPI 3: SOLICITUDES PENDIENTES (solo Admin CRAI) */}
            <div className={`p-3.5 rounded-2xl border transition-colors ${
              isDark ? 'bg-[#131f33] border-slate-800' : 'bg-white border-slate-200 shadow-sm'
            }`}>
              <p className="text-[9px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Clock className="w-3 h-3" /> SOLICITUDES PENDIENTES
              </p>
              <p className="text-2xl font-black mt-1 leading-none">{pendingRequests}</p>
              <p className="text-[10px] text-amber-500 font-semibold mt-1">
                {pendingRequests === 0 ? 'Sin solicitudes' : 'Requieren revisión'}
              </p>
            </div>

            {/* KPI 4: CONSULTAS NAPI IA (solo Admin CRAI) */}
            <div className={`p-3.5 rounded-2xl border transition-colors ${
              isDark ? 'bg-[#131f33] border-slate-800' : 'bg-white border-slate-200 shadow-sm'
            }`}>
              <p className="text-[9px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <MessageSquare className="w-3 h-3" /> CONSULTAS NAPI IA
              </p>
              <p className="text-2xl font-black mt-1 leading-none">{napiQueries}</p>
              <p className="text-[10px] text-purple-500 font-semibold mt-1">Asistente NAPI IA</p>
            </div>
          </>
        )}
      </div>

      {/* Proyectos por Carrera — Sede Maipú */}
      <div className={`rounded-2xl border p-4 transition-colors ${
        isDark ? 'bg-[#131f33] border-slate-800' : 'bg-white border-slate-200 shadow-sm'
      }`}>
        <div className="flex items-center gap-1.5 mb-3">
          <Layers className="w-4 h-4 text-blue-500" />
          <h3 className="text-xs font-black uppercase tracking-wider">
            Proyectos por Carrera — Sede Maipú
          </h3>
        </div>

        {careersList.length === 0 ? (
          <div className={`py-6 text-center rounded-xl border border-dashed ${
            isDark ? 'border-slate-800 text-slate-400' : 'border-slate-200 text-slate-500'
          }`}>
            <p className="text-xs font-semibold">
              Aún no hay proyectos archivados en Sede Maipú
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {careersList.map(([careerName, count]) => (
              <div key={careerName} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold truncate max-w-[240px] text-[11px]">{careerName}</span>
                  <span className="font-bold text-slate-500">{count}</span>
                </div>
                <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0f2942] dark:bg-blue-500 rounded-full transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.round((count / maxCareerCount) * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Toast informativo de sesión iniciada */}
      <div className={`p-2.5 rounded-xl border flex items-center gap-2 text-xs font-semibold ${
        isDark ? 'bg-slate-900 border-slate-800 text-slate-300' : 'bg-[#0f2942] text-white border-[#163a5c]'
      }`}>
        <Key className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span>Sesión iniciada: {user.name || 'Docente INACAP'}</span>
      </div>
    </div>
  );
};

/* ─── Projects Tab (Gestor del Repositorio) ─── */
const ProjectsTab = ({ projects }) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [search, setSearch] = useState('');
  const { openProjectDetail } = useAuth();

  const filtered = projects.filter(p =>
    p.title.toLowerCase().includes(search.toLowerCase()) ||
    (p.career && p.career.toLowerCase().includes(search.toLowerCase()))
  );

  return (
    <div className={`p-4 space-y-3 pb-12 transition-colors ${
      isDark ? 'text-slate-100' : 'text-[#0f2942]'
    }`}>
      <div>
        <h2 className="text-base font-black tracking-tight leading-snug">
          Gestor del Repositorio
        </h2>
        <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          Administra y consulta los proyectos archivados en Sede Maipú
        </p>
      </div>

      <input
        type="text"
        value={search}
        onChange={e => setSearch(e.target.value)}
        placeholder="Buscar proyecto por título o carrera..."
        className={`w-full px-3.5 py-2.5 rounded-xl text-xs border outline-none transition-colors ${
          isDark
            ? 'bg-[#131f33] border-slate-700 text-white placeholder-slate-500 focus:border-blue-400'
            : 'bg-white border-slate-300 text-[#0f2942] placeholder-slate-400 focus:border-[#0f2942]'
        }`}
      />

      {filtered.length === 0 ? (
        <div className={`rounded-2xl p-8 border text-center space-y-2 ${
          isDark ? 'bg-[#131f33] border-slate-800 text-slate-400' : 'bg-white border-slate-200 text-slate-500 shadow-sm'
        }`}>
          <FileText className="w-6 h-6 mx-auto opacity-60" />
          <p className="text-xs font-bold">
            Aún no hay proyectos archivados en Sede Maipú
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map(p => (
            <div
              key={p.id}
              className={`rounded-2xl p-4 border transition-colors space-y-2.5 ${
                isDark ? 'bg-[#131f33] border-slate-800' : 'bg-white border-slate-200 shadow-sm'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <h4 className="text-xs font-black leading-snug flex-1 line-clamp-2">
                  {p.title}
                </h4>
                <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full shrink-0 border ${
                  p.status === 'Publicado'
                    ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30'
                    : 'bg-slate-500/10 text-slate-500 border-slate-500/30'
                }`}>
                  {p.status}
                </span>
              </div>

              <p className="text-[10px] text-slate-400">
                {p.career} · {p.year} {p.authors ? `· ${p.authors.join(', ')}` : ''}
              </p>

              <div className="flex items-center justify-between pt-1">
                <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  isDark ? 'bg-slate-800 text-slate-200 border-slate-700' : 'bg-slate-100 text-[#0f2942] border-slate-200'
                }`}>
                  <Sparkles className="w-3 h-3 text-blue-500" />
                  {p.originalityScore}% Original
                </span>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openProjectDetail(p)}
                    className="px-2.5 py-1 text-[10px] font-bold rounded-lg bg-[#0f2942] text-white hover:bg-[#163a5c] transition-colors"
                  >
                    Ver Ficha
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/* ══════════════════════════════════════════
   COMPONENTE PRINCIPAL: AdminPanel
══════════════════════════════════════════ */
export const AdminPanel = () => {
  const { user, logout, projects, openNapi, selectedProject, closeProjectDetail } = useAuth();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [activeTab, setActiveTab] = useState('dashboard');

  return (
    <div className={`flex flex-col flex-1 h-full overflow-hidden transition-colors duration-200 ${
      isDark ? 'bg-[#0b1320]' : 'bg-[#f8fafc]'
    }`}>
      <AppBar user={user} onLogout={logout} />

      {/* Contenido de la pestaña activa */}
      <div className="flex-1 overflow-y-auto">
        {activeTab === 'dashboard' && <DashboardTab projects={projects} user={user} />}
        {activeTab === 'upload'    && <ProjectUploadSection onProjectAdded={() => setActiveTab('projects')} />}
        {activeTab === 'projects'  && <ProjectsTab projects={projects} openNapi={openNapi} />}
      </div>

      <BottomBar activeTab={activeTab} setActiveTab={setActiveTab} />

      {selectedProject && (
        <ProjectDetailModal project={selectedProject} onClose={closeProjectDetail} />
      )}
    </div>
  );
};
