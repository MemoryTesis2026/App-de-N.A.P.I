import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  API_BASE_URL,
  apiFetch,
  warmUpBackend,
  saveVerifiedLogin,
  getVerifiedCachedUser,
  removeVerifiedLogin
} from '../utils/apiClient';

export { API_BASE_URL };

const PROJECTS_CACHE_KEY = 'napi_projects_cache_v2';
const PROJECTS_FRESH_MS = 45_000;

const AuthContext = createContext(null);

const GUEST_USER = {
  role: 'guest', // 'guest' | 'teacher' | 'student' | 'admin'
  rol: 'guest',  // 'guest' | 'docente' | 'estudiante' | 'administrador'
  name: '',
  email: '',
  title: '',
  career: '',
  area: '',
  avatar: ''
};

// Normaliza el rol retornado por el backend ('docente'|'estudiante'|'administrador' o 'teacher'|'student'|'admin')
export const normalizeUserRole = (rawRole) => {
  const clean = String(rawRole || '').toLowerCase().trim();
  if (clean === 'docente' || clean === 'teacher') {
    return { role: 'teacher', rol: 'docente' };
  }
  if (clean === 'administrador' || clean === 'admin') {
    return { role: 'admin', rol: 'administrador' };
  }
  if (clean === 'estudiante' || clean === 'student' || clean === 'alumno') {
    return { role: 'student', rol: 'estudiante' };
  }
  return { role: null, rol: null };
};

// Convierte un proyecto de Supabase al formato esperado por los componentes móviles
export const normalizeProject = (sp, index = 0) => {
  if (!sp) return null;

  const rawStatus = sp.status || sp.estado || 'Publicado';
  let status = 'Publicado';
  if (rawStatus === 'Público' || rawStatus === 'Publicado') {
    status = 'Publicado';
  } else if (rawStatus === 'Oculto') {
    status = 'Oculto';
  } else {
    status = rawStatus;
  }

  const authors = Array.isArray(sp.authors)
    ? sp.authors
    : typeof sp.autores === 'string' && sp.autores.trim()
      ? sp.autores.split(',').map(a => a.trim()).filter(Boolean)
      : typeof sp.authors === 'string' && sp.authors.trim()
        ? sp.authors.split(',').map(a => a.trim()).filter(Boolean)
        : ['Estudiante INACAP'];

  const notaNum = parseFloat(String(sp.nota || sp.finalGrade || 6.5).replace(',', '.')) || 6.5;

  return {
    id: sp.id || `tesis-${index + 1}`,
    title: sp.title || sp.titulo || sp.nombre || 'Proyecto sin título',
    summary: sp.summary || sp.resumen || sp.desc || 'Sin resumen disponible.',
    career: sp.career || sp.carrera || 'Ingeniería en Informática',
    academicArea: sp.academicArea || sp.area || 'Informática, Ciberseguridad y Telecomunicaciones',
    year: String(sp.year || sp.anio || '2025'),
    authors,
    advisor: sp.advisor || 'Prof. Sede Maipú',
    methodology: sp.methodology || 'Metodología de investigación aplicada y desarrollo de proyecto INACAP.',
    conclusions: sp.conclusions || 'Proyecto validado e indexado en el repositorio académico de Sede Maipú.',
    originalityScore: sp.originalityScore || Math.min(98, Math.max(85, Math.round(notaNum * 14))),
    status,
    finalGrade: String(notaNum),
    nota: notaNum,
    archivo_url: sp.archivo_url || null,
    fileSize: sp.fileSize || '6.4 MB',
    pages: sp.pages || 85,
    views: sp.views ?? 120,
    featured: sp.featured ?? false,
    rating: sp.rating || 4.8,
    created_at: sp.created_at || null
  };
};

const validateExpectedRole = (role, expectedRole) => {
  if (!role || !['teacher', 'student', 'admin'].includes(role)) {
    throw new Error('El rol del usuario retornado no es válido para esta plataforma.');
  }
  if (expectedRole === 'student' && role !== 'student') {
    throw new Error('Esta cuenta pertenece a un perfil Docente/Administrador. Cambia a la pestaña Docente.');
  }
  if (expectedRole === 'teacher' && role === 'student') {
    throw new Error('Esta cuenta pertenece a un Estudiante. Cambia a la pestaña Estudiante.');
  }
};

const buildAuthenticatedUser = (apiUser, cleanEmail, role, rol, accessToken) => ({
  id: apiUser.id || '',
  role, // 'teacher' | 'student' | 'admin'
  rol,  // 'docente' | 'estudiante' | 'administrador'
  name: apiUser.nombre || apiUser.name || (role === 'student' ? 'Estudiante INACAP' : 'Docente INACAP'),
  email: apiUser.email || cleanEmail,
  title:
    role === 'admin'
      ? 'Administrador Sede Maipú'
      : role === 'teacher'
        ? 'Docente / Evaluador INACAP'
        : 'Estudiante INACAP Sede Maipú',
  career: apiUser.carrera || apiUser.career || 'Ingeniería en Informática',
  area: apiUser.area || 'Informática, Ciberseguridad y Telecomunicaciones',
  avatar: apiUser.avatar || '',
  accessToken: accessToken || null
});

export const AuthProvider = ({ children }) => {
  // Restaurar sesión guardada en localStorage
  const [user, setUser] = useState(() => {
    try {
      const savedUser = localStorage.getItem('napi_user');
      if (savedUser) {
        const parsed = JSON.parse(savedUser);
        if (parsed && parsed.email && parsed.role && parsed.role !== 'guest') {
          const { role, rol } = normalizeUserRole(parsed.role || parsed.rol);
          if (role) {
            return {
              ...GUEST_USER,
              ...parsed,
              role,
              rol: parsed.rol || rol
            };
          }
        }
      }
    } catch (e) {
      console.warn('Error al restaurar sesión desde localStorage:', e);
    }
    return GUEST_USER;
  });

  // Vista activa actual en la SPA ('landing' | 'admin' | 'student')
  const [activeView, setActiveView] = useState(() => {
    try {
      const savedUser = localStorage.getItem('napi_user');
      if (savedUser) {
        const parsed = JSON.parse(savedUser);
        const { role } = normalizeUserRole(parsed?.role || parsed?.rol);
        if (role === 'teacher' || role === 'admin') return 'admin';
        if (role === 'student') return 'student';
      }
    } catch (e) {}
    return 'landing';
  });

  // Restaurar proyectos reales sincronizados previamente desde Supabase para carga instantánea (0ms)
  const [projects, setProjects] = useState(() => {
    try {
      localStorage.removeItem('napi_projects'); // Limpiar caché antiguo de mock data
      const cached = localStorage.getItem(PROJECTS_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return [];
  });

  const [isLoadingProjects, setIsLoadingProjects] = useState(() => projects.length === 0);
  const inflightSyncRef = useRef(null);
  const lastProjectsSyncAtRef = useRef(0);

  // Sincronizar lista de proyectos desde Render / Supabase sin duplicar peticiones concurrentes
  const syncProjects = useCallback(async ({ force = false } = {}) => {
    if (!force && Date.now() - lastProjectsSyncAtRef.current < PROJECTS_FRESH_MS) {
      return;
    }
    if (inflightSyncRef.current) {
      return inflightSyncRef.current;
    }

    setIsLoadingProjects(prev => (projects.length === 0 ? true : prev));

    const task = (async () => {
      try {
        const res = await apiFetch('/api/projects', {
          method: 'GET',
          connectTimeout: 7000,
          timeoutMs: 20000
        });
        if (res.ok) {
          const data = await res.json();
          const remoteList = Array.isArray(data?.projects)
            ? data.projects
            : Array.isArray(data)
              ? data
              : [];

          const normalized = remoteList
            .filter(sp => sp && (sp.titulo || sp.title || sp.nombre))
            .map((sp, idx) => normalizeProject(sp, idx));

          setProjects(normalized);
          lastProjectsSyncAtRef.current = Date.now();
          try {
            localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify(normalized));
          } catch (e) {}
        }
      } catch (err) {
        console.warn('No se pudo conectar a GET /api/projects:', err);
      } finally {
        setIsLoadingProjects(false);
        inflightSyncRef.current = null;
      }
    })();

    inflightSyncRef.current = task;
    return task;
  }, [projects.length]);

  // Al montar: priorizar el calentamiento de la conexión de login antes de descargar proyectos
  useEffect(() => {
    let cancelled = false;

    if (activeView === 'landing') {
      warmUpBackend().finally(() => {
        if (!cancelled) {
          syncProjects();
        }
      });

      // Mantener caliente la instancia de Render mientras el usuario esté en la pantalla de login
      const keepAliveId = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          warmUpBackend({ force: true });
        }
      }, 4 * 60 * 1000);

      return () => {
        cancelled = true;
        clearInterval(keepAliveId);
      };
    }

    warmUpBackend();
    syncProjects();
    return () => {
      cancelled = true;
    };
  }, [activeView, syncProjects]);

  // Control de Modales
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState('teacher'); // 'teacher' | 'student'

  const [isNapiOpen, setIsNapiOpen] = useState(false);
  const [napiInitialPrompt, setNapiInitialPrompt] = useState('');

  const [selectedProject, setSelectedProject] = useState(null);

  const logout = useCallback(() => {
    setUser(GUEST_USER);
    try {
      localStorage.removeItem('napi_user');
    } catch (e) {}
    setIsNapiOpen(false);
    setSelectedProject(null);
    setActiveView('landing');
  }, []);

  // Petición remota al endpoint de login con reintento rápido ante microcorte
  const requestRemoteAuth = async (cleanEmail, cleanPassword) => {
    let res;
    try {
      res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          password: cleanPassword
        }),
        connectTimeout: 6000,
        timeoutMs: 22000
      });
    } catch (firstErr) {
      await new Promise(r => setTimeout(r, 350));
      try {
        res = await apiFetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            password: cleanPassword
          }),
          connectTimeout: 8000,
          timeoutMs: 25000
        });
      } catch (retryErr) {
        throw new Error('No se pudo conectar con el servidor N.A.P.I. Verifica tu conexión o intenta nuevamente.');
      }
    }

    let data = {};
    try {
      data = await res.json();
    } catch (parseErr) {
      throw new Error('Respuesta inválida del servidor de autenticación.');
    }

    return { res, data };
  };

  // Autenticación optimizada contra POST ${API_BASE_URL}/api/auth/login
  const login = async ({ email, password, expectedRole } = {}) => {
    const cleanEmail = (email || '').trim();
    const cleanPassword = (password || '').trim();

    if (!cleanEmail || !cleanPassword) {
      throw new Error('Por favor ingresa tu correo institucional y contraseña.');
    }

    // 1. Vía rápida (<15ms): si estas credenciales exactas ya fueron verificadas en este dispositivo,
    //    ingresar de inmediato y revalidar token/perfil en segundo plano contra Supabase.
    const cachedUser = await getVerifiedCachedUser(cleanEmail, cleanPassword);
    if (cachedUser) {
      validateExpectedRole(cachedUser.role, expectedRole);

      setUser(cachedUser);
      try {
        localStorage.setItem('napi_user', JSON.stringify(cachedUser));
      } catch (e) {}
      setActiveView(cachedUser.role === 'student' ? 'student' : 'admin');
      setIsAuthModalOpen(false);
      syncProjects();

      // Revalidación silenciosa en segundo plano
      requestRemoteAuth(cleanEmail, cleanPassword)
        .then(({ res, data }) => {
          if (res.status === 401 || res.status === 403) {
            removeVerifiedLogin(cleanEmail);
            logout();
            return;
          }
          if (res.ok && data?.success && data?.user) {
            const { role, rol } = normalizeUserRole(data.user.rol || data.user.role || cachedUser.role);
            if (role) {
              const refreshedUser = buildAuthenticatedUser(data.user, cleanEmail, role, rol, data.access_token);
              setUser(refreshedUser);
              try {
                localStorage.setItem('napi_user', JSON.stringify(refreshedUser));
              } catch (e) {}
              saveVerifiedLogin(cleanEmail, cleanPassword, refreshedUser);
            }
          }
        })
        .catch(() => {});

      return cachedUser;
    }

    // 2. Autenticación directa en vivo sobre conexión precalentada
    const { res, data } = await requestRemoteAuth(cleanEmail, cleanPassword);

    if (!res.ok || !data.success || !data.user) {
      throw new Error(data.detail || data.message || 'Credenciales inválidas. Verifica tu correo y contraseña.');
    }

    const { role, rol } = normalizeUserRole(data.user.rol || data.user.role || expectedRole);
    validateExpectedRole(role, expectedRole);

    const authenticatedUser = buildAuthenticatedUser(data.user, cleanEmail, role, rol, data.access_token);

    setUser(authenticatedUser);
    try {
      localStorage.setItem('napi_user', JSON.stringify(authenticatedUser));
    } catch (e) {}

    // Guardar hash criptográfico verificado sin bloquear la transición de pantalla
    saveVerifiedLogin(cleanEmail, cleanPassword, authenticatedUser);

    setActiveView(role === 'student' ? 'student' : 'admin');
    setIsAuthModalOpen(false);
    syncProjects();

    return authenticatedUser;
  };

  // Helpers compatibles con componentes existentes (usan login real en Render)
  const loginTeacher = async (customData = {}) => {
    return login({
      email: customData.email || 'docente.maipu@inacap.cl',
      password: customData.password || 'InacapPassword123!',
      expectedRole: 'teacher'
    });
  };

  const loginStudent = async (customData = {}) => {
    return login({
      email: customData.email || 'flavio.escobar@inacapmail.cl',
      password: customData.password || 'InacapPassword123!',
      expectedRole: 'student'
    });
  };

  const openAuthModal = (tab = 'teacher') => {
    setAuthModalTab(tab);
    setIsAuthModalOpen(true);
    warmUpBackend();
  };

  const closeAuthModal = () => {
    setIsAuthModalOpen(false);
  };

  // Gestión de NAPI
  const openNapi = (initialPrompt = '') => {
    setNapiInitialPrompt(initialPrompt);
    setIsNapiOpen(true);
  };

  const closeNapi = () => {
    setIsNapiOpen(false);
  };

  // Gestión de Tesis sincronizada con Supabase
  const addProject = async (newProject, rawFile = null) => {
    const tempId = `tesis-${Date.now().toString().slice(-4)}`;
    const optimisticProject = normalizeProject({
      ...newProject,
      id: tempId,
      views: 1,
      rating: 5.0,
      status: newProject.status || 'Publicado',
      featured: false
    });

    setProjects(prev => [optimisticProject, ...prev]);

    try {
      const formData = new FormData();
      formData.append('titulo', optimisticProject.title);
      formData.append('carrera', optimisticProject.career);
      formData.append('anio', parseInt(optimisticProject.year, 10) || 2025);
      formData.append(
        'autores',
        Array.isArray(optimisticProject.authors)
          ? optimisticProject.authors.join(', ')
          : String(optimisticProject.authors || '')
      );
      formData.append('resumen', optimisticProject.summary);
      formData.append('nota', parseFloat(String(optimisticProject.finalGrade || '6.5').replace(',', '.')) || 6.5);
      formData.append('area', optimisticProject.academicArea || 'Informática, Ciberseguridad y Telecomunicaciones');
      formData.append('stack', '');
      formData.append('estado', optimisticProject.status === 'Publicado' ? 'Público' : 'Oculto');
      if (rawFile) {
        formData.append('archivo', rawFile);
      }

      const resp = await fetch(`${API_BASE_URL}/api/projects`, {
        method: 'POST',
        body: formData
      });

      if (resp.ok) {
        const savedData = await resp.json();
        if (savedData?.project) {
          const normalizedSaved = normalizeProject(savedData.project);
          setProjects(prev => {
            const next = prev.map(p => (p.id === tempId ? normalizedSaved : p));
            try {
              localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify(next));
            } catch (e) {}
            return next;
          });
          return normalizedSaved;
        }
      }
    } catch (err) {
      console.warn('No se pudo sincronizar nuevo proyecto con el servidor:', err);
    }

    return optimisticProject;
  };

  const toggleProjectStatus = async (id) => {
    let targetProject = null;
    setProjects(prev =>
      prev.map(p => {
        if (p.id === id) {
          const nextStatus = p.status === 'Publicado' ? 'Oculto' : 'Publicado';
          targetProject = { ...p, status: nextStatus };
          return targetProject;
        }
        return p;
      })
    );

    if (targetProject) {
      try {
        await apiFetch(`/api/projects/${encodeURIComponent(id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            estado: targetProject.status === 'Publicado' ? 'Público' : 'Oculto'
          })
        });
      } catch (err) {
        console.warn('Error actualizando estado del proyecto en Supabase:', err);
      }
    }
  };

  const deleteProject = async (id) => {
    setProjects(prev => prev.filter(p => p.id !== id));
    try {
      await apiFetch(`/api/projects/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      });
    } catch (err) {
      console.warn('Error eliminando proyecto en Supabase:', err);
    }
  };

  const openProjectDetail = (project) => {
    if (!project) return;
    const normalized = normalizeProject(project);
    setProjects(prev => prev.map(p => (p.id === normalized.id ? { ...p, views: (p.views || 0) + 1 } : p)));
    setSelectedProject(normalized);
  };

  const closeProjectDetail = () => {
    setSelectedProject(null);
  };

  return (
    <AuthContext.Provider
      value={{
        API_BASE_URL,
        user,
        login,
        loginTeacher,
        loginStudent,
        logout,
        projects,
        isLoadingProjects,
        syncProjects,
        addProject,
        toggleProjectStatus,
        deleteProject,
        activeView,
        setActiveView,
        isAuthModalOpen,
        authModalTab,
        openAuthModal,
        closeAuthModal,
        isNapiOpen,
        napiInitialPrompt,
        openNapi,
        closeNapi,
        selectedProject,
        openProjectDetail,
        closeProjectDetail
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
