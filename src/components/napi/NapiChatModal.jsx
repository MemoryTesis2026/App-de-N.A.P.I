import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth, API_BASE_URL, normalizeProject } from '../../context/AuthContext';
import { apiFetch } from '../../utils/apiClient';
import { useTheme } from '../../context/ThemeContext';
import {
  analyzeThesisSimilarity,
  findExactProjectMatch,
  isExistenceQuery,
  isExplanationQuery,
  extractCandidateTitle,
  QUICK_PROMPTS
} from '../../data/napiKnowledge';
import napiLogo from '../../assets/napi-logo.png';
import {
  Bot,
  Send,
  X,
  RotateCcw,
  Copy,
  Check,
  TrendingUp,
  Mic,
  MicOff,
  Volume2,
  VolumeX
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { TextToSpeech } from '@capacitor-community/text-to-speech';

const VOICE_LANG = 'es-CL';

const getSyncRole = (user) => {
  if (!user) return 'estudiante';
  if (user.rol && user.rol !== 'guest') return user.rol;
  if (user.role === 'teacher') return 'docente';
  if (user.role === 'admin') return 'administrador';
  return 'estudiante';
};

const getDefaultGreeting = (user) => {
  if (user && user.role !== 'guest' && user.name) {
    return {
      id: 'greeting-1',
      sender: 'napi',
      isGreeting: true,
      text: `¡Hola ${user.name.split(' ')[0]}! Soy NAPI, tu asistente de proyectos de título para ${user.career || 'INACAP Sede Maipú'} 🤖✨\n\nEscribe la idea de tu proyecto de título y analizaré su similitud con el repositorio oficial en la nube.`,
      ts: 'Ahora'
    };
  }
  return {
    id: 'greeting-1',
    sender: 'napi',
    isGreeting: true,
    text: '¡Hola! Soy NAPI, tu asistente de titulación para INACAP Sede Maipú 🤖✨\n\nEscribe el título de tu propuesta y analizo la similitud al instante.',
    ts: 'Ahora'
  };
};

const buildExistingProjectReply = (exactProject) => {
  const authorsLabel = Array.isArray(exactProject.authors)
    ? exactProject.authors.join(', ')
    : String(exactProject.authors || 'Estudiante INACAP');

  const summarySnippet = exactProject.summary
    ? `\n📝 Resumen: ${exactProject.summary}`
    : '';

  const text =
    `✅ Sí, el proyecto "${exactProject.title}" YA EXISTE en el repositorio institucional de INACAP Sede Maipú.\n\n` +
    `📌 Título registrado: ${exactProject.title}\n` +
    `🎓 Carrera: ${exactProject.career || 'INACAP Sede Maipú'}\n` +
    `📅 Año: ${exactProject.year || '2025'}\n` +
    `👤 Autores: ${authorsLabel}` +
    `${summarySnippet}\n\n` +
    `Al encontrarse ya registrado en el catálogo oficial, no puede inscribirse con el mismo título ni alcance. Te recomendamos diferenciar la problemática, el sector productivo o la arquitectura tecnológica.`;

  return {
    id: `napi-${Date.now() + 1}`,
    sender: 'napi',
    text,
    analysis: {
      originalityScore: 0,
      similarityScore: 100,
      level: 'Proyecto Existente en Repositorio (100% Coincidencia)',
      matches: [
        {
          project: exactProject,
          similarity: 100
        }
      ]
    },
    ts: 'Ahora'
  };
};

export const NapiChatModal = () => {
  const {
    user,
    isNapiOpen,
    closeNapi,
    napiInitialPrompt,
    openNapi,
    projects,
    syncProjects,
    openProjectDetail
  } = useAuth();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [messages, setMessages] = useState(() => [getDefaultGreeting(user)]);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [copied, setCopied] = useState(null);
  const endRef = useRef(null);
  const loadedUserRef = useRef('');
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const isNative = Capacitor.isNativePlatform();
  const webRecRef = useRef(null);

  const isRecordingRef = useRef(false); // interruptor manual ON/OFF
  const inputRef = useRef('');
  const baseTextRef = useRef('');
  useEffect(() => { inputRef.current = input; }, [input]);

  function apagarMicrofono() {
    isRecordingRef.current = false;
    setListening(false);
    try { webRecRef.current?.abort(); } catch (e) {}
    webRecRef.current = null;
    if (isNative) {
      try { SpeechRecognition.stop(); } catch (e) {}
      try { SpeechRecognition.removeAllListeners(); } catch (e) {}
    }
  }

  function detenerTodo() {
    apagarMicrofono();
    try { if (isNative) TextToSpeech.stop(); } catch (e) {}
    try { window.speechSynthesis?.cancel(); } catch (e) {}
    setSpeaking(false);
  }

  // Detener voz y micrófono al cerrar el modal / desmontar
  useEffect(() => {
    if (!isNapiOpen) detenerTodo();
  }, [isNapiOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { detenerTodo(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const volcarTexto = (transcript) => {
    const base = baseTextRef.current;
    setInput((base ? base + ' ' : '') + transcript);
  };

  // Sesión nativa (se reinicia sola mientras el interruptor siga en ON)
  const iniciarSesionNativa = async () => {
    baseTextRef.current = inputRef.current.trim();
    await SpeechRecognition.removeAllListeners();
    await SpeechRecognition.addListener('partialResults', (data) => {
      if (!isRecordingRef.current) return;
      const text = data?.matches?.[0];
      if (text) volcarTexto(text);
    });
    await SpeechRecognition.addListener('listeningState', (state) => {
      // Si el motor se detiene solo (silencio) y el usuario no apagó, reanudar
      if (state?.status === 'stopped' && isRecordingRef.current) {
        setTimeout(() => {
          if (isRecordingRef.current) iniciarSesionNativa().catch(() => apagarMicrofono());
        }, 150);
      }
    });
    await SpeechRecognition.start({
      language: VOICE_LANG,
      maxResults: 1,
      partialResults: true,
      popup: false
    });
  };

  // Micrófono: interruptor manual ON/OFF (es-CL)
  const iniciarDictadoVoz = async () => {
    setVoiceError('');

    // OFF inmediato (segundo toque)
    if (isRecordingRef.current) {
      apagarMicrofono();
      return;
    }

    // ON inmediato (primer toque)
    isRecordingRef.current = true;
    setListening(true);

    // Detener lectura en voz alta para no captar el audio del altavoz
    try { if (isNative) TextToSpeech.stop(); else window.speechSynthesis?.cancel(); } catch (e) {}
    setSpeaking(false);

    if (isNative) {
      try {
        const { available } = await SpeechRecognition.available();
        if (!available) {
          setVoiceError('Reconocimiento de voz no disponible en este dispositivo.');
          apagarMicrofono();
          return;
        }
        const perm = await SpeechRecognition.requestPermissions();
        if (perm.speechRecognition !== 'granted') {
          setVoiceError('Permiso de micrófono denegado.');
          apagarMicrofono();
          return;
        }
        // El usuario pudo apagarlo mientras se pedían permisos
        if (!isRecordingRef.current) return;
        await iniciarSesionNativa();
      } catch (err) {
        console.warn('Error de reconocimiento de voz:', err);
        setVoiceError('No se pudo usar el micrófono.');
        apagarMicrofono();
      }
      return;
    }

    // Navegador web (respaldo)
    const WebRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!WebRec) {
      setVoiceError('Tu navegador no soporta dictado por voz.');
      apagarMicrofono();
      return;
    }
    baseTextRef.current = inputRef.current.trim();
    const crearSesionWeb = () => {
      const rec = new WebRec();
      rec.lang = VOICE_LANG;
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e) => {
        let t = '';
        for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
        volcarTexto(t);
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          setVoiceError('Permiso de micrófono denegado.');
          apagarMicrofono();
        }
      };
      rec.onend = () => {
        // Solo reanuda si el usuario no lo apagó manualmente
        if (isRecordingRef.current && webRecRef.current === rec) {
          baseTextRef.current = inputRef.current.trim();
          webRecRef.current = crearSesionWeb();
        }
      };
      webRecRef.current = rec;
      try { rec.start(); } catch (e) { apagarMicrofono(); }
      return rec;
    };
    crearSesionWeb();
  };

  // Leer en voz alta la última respuesta de la IA (toggle)
  const leerUltimaRespuestaIA = async () => {
    setVoiceError('');
    if (speaking) {
      try { if (isNative) await TextToSpeech.stop(); } catch (e) {}
      try { window.speechSynthesis?.cancel(); } catch (e) {}
      setSpeaking(false);
      return;
    }
    const last = [...messages].reverse().find((m) => m.sender === 'napi' && m.text);
    if (!last) return;
    const text = last.text
      .replace(/<[^>]*>/g, '')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
      .replace(/[*_`#]/g, '')
      .trim();
    if (!text) return;

    // Detener micrófono si estaba activo
    if (listening) {
      apagarMicrofono();
      setListening(false);
    }

    setSpeaking(true);
    try {
      if (isNative) {
        await TextToSpeech.speak({
          text,
          lang: VOICE_LANG,
          rate: 1.0,
          pitch: 1.0,
          volume: 1.0,
          category: 'playback',
          queueStrategy: 0
        });
        setSpeaking(false);
      } else if (window.speechSynthesis) {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = VOICE_LANG;
        u.volume = 1.0;
        u.onend = () => setSpeaking(false);
        u.onerror = () => setSpeaking(false);
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(u);
      } else {
        setSpeaking(false);
        setVoiceError('Tu navegador no soporta texto a voz.');
      }
    } catch (err) {
      console.warn('Error de texto a voz:', err);
      setSpeaking(false);
      setVoiceError('No se pudo reproducir la voz.');
    }
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, typing, loadingHistory]);

  // Persistir mensaje en Supabase para que esté disponible en web y móvil
  const persistMessage = useCallback(
    async (sender, text, metadata = {}) => {
      if (!user || user.role === 'guest' || !user.email) return;
      const syncRole = getSyncRole(user);
      try {
        await apiFetch('/api/chat/message', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: user.email,
            role: syncRole,
            sender,
            text,
            message: text,
            metadata
          })
        });
      } catch (err) {
        console.warn('No se pudo persistir el mensaje en Supabase:', err);
      }
    },
    [user]
  );

  // Cargar historial de chat desde Supabase cuando un usuario autenticado abre NAPI
  const loadChatHistory = useCallback(async () => {
    if (!user || user.role === 'guest' || !user.email) {
      setMessages([getDefaultGreeting(user)]);
      return;
    }

    setLoadingHistory(true);
    try {
      const syncRole = getSyncRole(user);
      // Consultar con el rol del usuario y con el rol equivalente en español usado en la web
      const primaryUrl = `${API_BASE_URL}/api/chat/history?email=${encodeURIComponent(user.email)}&role=${encodeURIComponent(user.role)}`;
      const webSyncUrl =
        syncRole !== user.role
          ? `${API_BASE_URL}/api/chat/history?email=${encodeURIComponent(user.email)}&role=${encodeURIComponent(syncRole)}`
          : null;

      const responses = await Promise.all([
        apiFetch(primaryUrl).catch(() => null),
        webSyncUrl ? apiFetch(webSyncUrl).catch(() => null) : Promise.resolve(null)
      ]);

      const mergedMap = new Map();
      for (const res of responses) {
        if (res && res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.messages)) {
            data.messages.forEach((m) => {
              const msgText = m.message || m.text || '';
              if (!msgText && m.sender !== 'card') return;
              const key = m.id || `${m.sender}-${m.created_at}-${msgText.slice(0, 24)}`;
              if (!mergedMap.has(key)) {
                mergedMap.set(key, m);
              }
            });
          }
        }
      }

      const rawList = Array.from(mergedMap.values()).sort((a, b) => {
        const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
        const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
        return ta - tb;
      });

      if (rawList.length > 0) {
        const formatted = rawList
          .filter((m) => m.sender === 'user' || m.sender === 'napi')
          .map((m, idx) => {
            let tsLabel = 'Sincronizado';
            if (m.created_at) {
              try {
                const d = new Date(m.created_at);
                tsLabel = d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
              } catch (e) {}
            }
            return {
              id: m.id || `hist-${idx}-${Date.now()}`,
              sender: m.sender === 'user' ? 'user' : 'napi',
              text: (m.message || m.text || '').replace(/<[^>]*>/g, ''),
              analysis: m.metadata?.analysis || null,
              ts: tsLabel
            };
          });

        if (formatted.length > 0) {
          setMessages(formatted);
          return;
        }
      }

      setMessages([getDefaultGreeting(user)]);
    } catch (err) {
      console.warn('Error cargando historial de chat desde Supabase:', err);
      setMessages([getDefaultGreeting(user)]);
    } finally {
      setLoadingHistory(false);
    }
  }, [user]);

  // Recargar historial al abrir el modal o cambiar de usuario
  useEffect(() => {
    if (!isNapiOpen) return;
    const userKey = `${user?.email || 'guest'}_${user?.role || 'guest'}`;
    if (loadedUserRef.current !== userKey) {
      loadedUserRef.current = userKey;
      loadChatHistory();
    }
  }, [isNapiOpen, user?.email, user?.role, loadChatHistory]);

  // Limpiar referencia al cerrar sesión
  useEffect(() => {
    if (!user || user.role === 'guest') {
      loadedUserRef.current = '';
      setMessages([getDefaultGreeting(null)]);
    }
  }, [user]);

  const handleSend = useCallback(
    async (overrideText) => {
      const q = (typeof overrideText === 'string' ? overrideText : input).trim();
      if (!q || typing) return;

      const userMsgId = `usr-${Date.now()}`;
      const userMessageObj = {
        id: userMsgId,
        sender: 'user',
        text: q,
        ts: 'Ahora'
      };

      // Construir historial previo para el contexto conversacional del motor RAG
      const historyForApi = messages
        .filter((m) => !m.isGreeting && (m.sender === 'user' || m.sender === 'napi') && m.text)
        .slice(-8)
        .map((m) => ({
          role: m.sender === 'user' ? 'user' : 'model',
          content: m.text
        }));

      // Si el usuario primero escribió el título en el turno anterior y ahora pregunta "¿existe?"
      const lastUserMessage = [...messages]
        .reverse()
        .find((m) => m.sender === 'user' && m.text);

      setMessages((prev) => [...prev, userMessageObj]);
      if (typeof overrideText !== 'string') {
        setInput('');
      }
      setTyping(true);

      // Persistir consulta del usuario en Supabase
      persistMessage('user', q, {});

      const askingExistence = isExistenceQuery(q);
      const askingExplanation = isExplanationQuery(q);
      const candidateFromQuery = extractCandidateTitle(q);
      const followUpTarget =
        askingExistence && candidateFromQuery.length < 4 && lastUserMessage?.text
          ? lastUserMessage.text
          : null;

      // 1. Verificar coincidencia textual contra los proyectos ya cargados en memoria
      let exactProject = !askingExplanation
        ? findExactProjectMatch(q, projects) ||
          (followUpTarget ? findExactProjectMatch(followUpTarget, projects) : null)
        : null;

      // 2. Si no apareció en caché local y pregunta si existe (o aún no hay proyectos cargados),
      //    consultar en vivo GET /api/projects para detectar proyectos recién subidos en la web
      let activeCatalog = projects;
      if (!exactProject && !askingExplanation && (askingExistence || projects.length === 0)) {
        try {
          const freshRes = await apiFetch('/api/projects', {
            method: 'GET',
            connectTimeout: 5000,
            timeoutMs: 12000
          });
          if (freshRes.ok) {
            const freshJson = await freshRes.json();
            const rawRemote = Array.isArray(freshJson?.projects)
              ? freshJson.projects
              : Array.isArray(freshJson)
                ? freshJson
                : [];
            const normalizedRemote = rawRemote
              .filter((sp) => sp && (sp.titulo || sp.title || sp.nombre))
              .map((sp, idx) => normalizeProject(sp, idx));

            if (normalizedRemote.length > 0) {
              activeCatalog = normalizedRemote;
              exactProject =
                findExactProjectMatch(q, normalizedRemote) ||
                (followUpTarget ? findExactProjectMatch(followUpTarget, normalizedRemote) : null);
              if (syncProjects) {
                syncProjects({ force: true }).catch(() => {});
              }
            }
          }
        } catch (err) {
          // Continuar con el flujo habitual si la red falla temporalmente
        }
      }

      // 3. Si el proyecto existe textualmente en el repositorio oficial, confirmarlo de inmediato
      if (exactProject) {
        const exactReply = buildExistingProjectReply(exactProject);
        setMessages((prev) => [...prev, exactReply]);
        setTyping(false);
        persistMessage('napi', exactReply.text, { analysis: exactReply.analysis });
        return;
      }

      const requestAnalyze = async () => {
        try {
          const res = await apiFetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              query: q,
              carrera: user?.career || null,
              history: historyForApi
            }),
            timeoutMs: 30000
          });
          if (!res.ok) return null;
          const data = await res.json();
          if (data && data.analisis) return data;
          return null;
        } catch (err) {
          return null;
        }
      };

      let data = await requestAnalyze();
      if (!data) {
        // Reintento breve por si la instancia Free de Render estaba despertando
        await new Promise((r) => setTimeout(r, 1000));
        data = await requestAnalyze();
      }

      let replyObj;

      if (data && data.analisis) {
        const topSim = Math.round(Number(data.top_similitud || 0));
        const originalityScore = Math.max(0, Math.min(100, 100 - topSim));
        const hasMatches = Array.isArray(data.similares) && data.similares.length > 0;

        let matches = [];
        if (hasMatches) {
          matches = data.similares.slice(0, 3).map((sim) => {
            const simPct = Math.round(
              sim.porcentaje_similitud ?? (sim.similitud ? sim.similitud * 100 : topSim)
            );
            const matchedProject =
              activeCatalog.find(
                (p) =>
                  String(p.id) === String(sim.id) ||
                  p.title?.toLowerCase() === String(sim.titulo || '').toLowerCase()
              ) || {
                id: sim.id || `sim-${Math.random()}`,
                title: sim.titulo || 'Proyecto INACAP',
                summary: sim.resumen || 'Proyecto indexado en el repositorio de INACAP Sede Maipú.',
                career: sim.carrera || 'INACAP Sede Maipú',
                year: String(sim.anio || '2025'),
                authors: sim.autores
                  ? String(sim.autores)
                      .split(',')
                      .map((a) => a.trim())
                  : ['Estudiante INACAP'],
                advisor: 'Prof. Sede Maipú',
                originalityScore: Math.max(0, 100 - simPct),
                status: 'Publicado'
              };

            return {
              project: matchedProject,
              similarity: simPct
            };
          });
        }

        // Verificar también si alguno de los similares devueltos por /api/analyze coincide textualmente
        const exactFromAnalyze = !askingExplanation
          ? findExactProjectMatch(
              q,
              matches.map((m) => m.project)
            ) ||
            (followUpTarget
              ? findExactProjectMatch(
                  followUpTarget,
                  matches.map((m) => m.project)
                )
              : null)
          : null;

        if (exactFromAnalyze) {
          replyObj = buildExistingProjectReply(exactFromAnalyze);
        } else {
          let analysisCard = null;
          if (matches.length > 0 && (historyForApi.length === 0 || askingExistence || topSim >= 30)) {
            analysisCard = {
              originalityScore,
              similarityScore: topSim,
              level:
                data.nivel_riesgo === 'ALTO'
                  ? 'Alta Similitud con Tesis Previas'
                  : data.nivel_riesgo === 'MEDIO'
                    ? 'Similitud Moderada (Requiere Diferenciación)'
                    : 'Alta Originalidad en Sede Maipú',
              matches
            };
          }

          let finalText = data.analisis;
          if (
            askingExistence &&
            candidateFromQuery.length >= 3 &&
            !/^(si\b|sí\b|no existe|actualmente no existe)/i.test(finalText.trim())
          ) {
            finalText =
              topSim >= 45 && matches.length > 0
                ? `ℹ️ No existe un proyecto registrado con ese nombre exacto en el repositorio de Sede Maipú, pero sí se encontraron proyectos similares (${topSim}% de similitud):\n\n${finalText}`
                : `❌ No existe ningún proyecto registrado con ese nombre exacto en el repositorio institucional de INACAP Sede Maipú.\n\n${finalText}`;
          }

          replyObj = {
            id: `napi-${Date.now() + 1}`,
            sender: 'napi',
            text: finalText,
            analysis: analysisCard,
            ts: 'Ahora'
          };
        }
      } else {
        // Respaldo local si no hay conexión a internet
        const fallback = analyzeThesisSimilarity(followUpTarget || q, '', '', activeCatalog);
        if (fallback.exactMatch) {
          replyObj = buildExistingProjectReply(fallback.exactMatch);
        } else {
          const prefix =
            askingExistence && candidateFromQuery.length >= 3
              ? '❌ No existe un proyecto registrado con ese nombre exacto en el repositorio sincronizado.\n\n'
              : '';
          const fallbackText = `${prefix}${fallback.level}.\n\n• ${fallback.tips.join('\n• ')}`;
          replyObj = {
            id: `napi-${Date.now() + 1}`,
            sender: 'napi',
            text: fallbackText,
            analysis: {
              originalityScore: fallback.originalityScore,
              similarityScore: fallback.similarityScore,
              level: fallback.level,
              matches: fallback.matches || []
            },
            ts: 'Ahora'
          };
        }
      }

      setMessages((prev) => [...prev, replyObj]);
      setTyping(false);

      // Persistir respuesta de NAPI en Supabase
      persistMessage('napi', replyObj.text, replyObj.analysis ? { analysis: replyObj.analysis } : {});
    },
    [input, typing, messages, user, projects, syncProjects, persistMessage]
  );

  // Ejecutar prompt inicial cuando se abre desde otro botón (ej. "Consultar NAPI")
  useEffect(() => {
    if (napiInitialPrompt && isNapiOpen && napiInitialPrompt.length > 3) {
      const promptToRun = napiInitialPrompt;
      openNapi(''); // limpiar prompt inicial para no re-ejecutarlo
      handleSend(promptToRun);
    }
  }, [napiInitialPrompt, isNapiOpen, openNapi, handleSend]);

  if (!isNapiOpen) return null;

  const handleCopy = (id, text) => {
    navigator.clipboard?.writeText(text);
    setCopied(id);
    setTimeout(() => setCopied(null), 2000);
  };

  const resetChat = async () => {
    if (user && user.role !== 'guest' && user.email) {
      const syncRole = getSyncRole(user);
      try {
        await Promise.all([
          apiFetch(
            `${API_BASE_URL}/api/chat/history?email=${encodeURIComponent(user.email)}&role=${encodeURIComponent(user.role)}`,
            { method: 'DELETE' }
          ).catch(() => {}),
          syncRole !== user.role
            ? apiFetch(
                `${API_BASE_URL}/api/chat/history?email=${encodeURIComponent(user.email)}&role=${encodeURIComponent(syncRole)}`,
                { method: 'DELETE' }
              ).catch(() => {})
            : Promise.resolve()
        ]);
      } catch (err) {
        console.warn('Error al limpiar historial en Supabase:', err);
      }
    }

    setMessages([
      {
        id: `reset-${Date.now()}`,
        sender: 'napi',
        isGreeting: true,
        text: 'Historial reiniciado en la nube. Escribe tu propuesta de tesis 👇',
        ts: 'Ahora'
      }
    ]);
  };

  return (
    <>
      <div
        className="absolute inset-0 z-40 bg-black/40 backdrop-blur-[1px] transition-opacity"
        onClick={closeNapi}
      />

      <div
        className={`absolute bottom-20 right-3 sm:right-4 z-50 flex flex-col w-[325px] max-w-[calc(100%-1.5rem)] h-[440px] max-h-[62vh] rounded-2xl shadow-2xl border overflow-hidden animate-in zoom-in-95 slide-in-from-bottom-4 duration-200 transition-colors ${
          isDark
            ? 'bg-[#0f172a] text-slate-100 border-slate-700 shadow-black/80'
            : 'bg-white text-[#0f2942] border-slate-200 shadow-xl'
        }`}
      >
        {/* Header NAPI */}
        <div
          className={`flex items-center justify-between px-3.5 py-2.5 shrink-0 border-b ${
            isDark ? 'bg-[#0a192f] border-slate-800' : 'bg-[#0f2942] border-[#163a5c]'
          }`}
        >
          <div className="flex items-center gap-2">
            <div className="relative bg-white p-1 rounded-xl border border-slate-200 shadow-sm shrink-0">
              <img src={napiLogo} alt="NAPI" className="w-6 h-4.5 object-contain" />
              <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 bg-emerald-500 rounded-full border border-[#0f2942]" />
            </div>
            <div>
              <p className="text-xs font-black text-white tracking-wide">N.A.P.I.</p>
              <p className="text-[9px] text-blue-200 font-semibold">
                {user && user.role !== 'guest'
                  ? `Sincronizado • ${user.name.split(' ')[0]}`
                  : 'Asistente IA • INACAP Maipú'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={leerUltimaRespuestaIA}
              title={speaking ? 'Detener lectura' : 'Leer última respuesta en voz alta'}
              aria-pressed={speaking}
              className={`relative p-1.5 rounded-lg border transition-colors ${
                speaking
                  ? 'text-green-500 border-green-500 bg-green-500/15 animate-pulse'
                  : 'text-red-500 border-red-500/60 bg-red-500/10'
              }`}
            >
              {speaking ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={resetChat}
              title="Limpiar historial de chat"
              className="p-1.5 text-slate-300 hover:text-white rounded-lg transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={closeNapi}
              title="Cerrar"
              className="p-1.5 text-slate-300 hover:text-white rounded-lg transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sugerencias rápidas */}
        <div
          className={`px-2.5 py-1.5 flex gap-1.5 overflow-x-auto shrink-0 border-b ${
            isDark ? 'bg-[#162032] border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          {QUICK_PROMPTS.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={typing}
              onClick={() => handleSend(p.text)}
              className={`whitespace-nowrap px-2 py-0.5 rounded-full text-[9px] font-semibold shrink-0 transition-colors border disabled:opacity-50 ${
                isDark
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  : 'bg-white hover:bg-slate-100 text-[#0f2942] border-slate-200 shadow-xs'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Mensajes */}
        <div
          className={`flex-1 p-3 overflow-y-auto space-y-2.5 text-xs ${
            isDark ? 'bg-[#0b1320]' : 'bg-[#f8fafc]'
          }`}
        >
          {loadingHistory && (
            <div className="flex items-center justify-center gap-2 text-slate-400 text-[10px] py-4">
              <Bot className="w-3.5 h-3.5 animate-spin text-blue-500" />
              <span>Sincronizando historial con Supabase...</span>
            </div>
          )}

          {!loadingHistory &&
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl p-2.5 space-y-2 text-xs ${
                    msg.sender === 'user'
                      ? 'bg-[#0f2942] text-white rounded-br-none shadow-sm'
                      : isDark
                        ? 'bg-[#162032] text-slate-100 border border-slate-800 rounded-bl-none shadow-sm'
                        : 'bg-white text-[#0f2942] border border-slate-200 shadow-xs rounded-bl-none'
                  }`}
                >
                  <p className="leading-relaxed whitespace-pre-line text-[11px]">{msg.text}</p>

                  {msg.analysis && (
                    <div
                      className={`mt-2 pt-2 border-t space-y-2 ${
                        isDark ? 'border-slate-800' : 'border-slate-100'
                      }`}
                    >
                      <div className="p-2 rounded-xl bg-[#0f2942] text-white space-y-1.5 shadow-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-[9px] font-semibold text-blue-200">Originalidad:</span>
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-blue-600 text-white">
                            {msg.analysis.originalityScore}%
                          </span>
                        </div>
                        <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full bg-blue-400"
                            style={{ width: `${msg.analysis.originalityScore}%` }}
                          />
                        </div>
                        <p className="text-[9px] text-blue-200">{msg.analysis.level}</p>
                      </div>

                      {msg.analysis.matches?.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[9px] font-bold flex items-center gap-1 text-slate-400">
                            <TrendingUp className="w-3 h-3 text-blue-500" />{' '}
                            {msg.analysis.similarityScore === 100
                              ? 'Proyecto existente en Supabase:'
                              : 'Proyectos similares en Supabase:'}
                          </p>
                          {msg.analysis.matches.slice(0, 3).map((m, i) => (
                            <div
                              key={i}
                              onClick={() => openProjectDetail(m.project)}
                              className={`p-1.5 rounded-xl border flex items-center justify-between cursor-pointer text-[9px] transition-colors ${
                                isDark
                                  ? 'bg-slate-800/80 border-slate-700 hover:bg-slate-700'
                                  : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              <span className="font-semibold truncate max-w-[140px]">
                                {m.project.title}
                              </span>
                              <span className="font-bold text-blue-500 shrink-0">
                                {m.similarity}% sim.
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(
                            msg.id,
                            `NAPI · Originalidad: ${msg.analysis.originalityScore}%\n${msg.analysis.level}\n\n${msg.text}`
                          )
                        }
                        className={`w-full py-1 rounded-lg border text-[9px] font-bold flex items-center justify-center gap-1 transition-colors ${
                          isDark
                            ? 'border-slate-700 hover:bg-slate-800 text-slate-300'
                            : 'border-slate-200 hover:bg-slate-100 text-[#0f2942]'
                        }`}
                      >
                        {copied === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-500" />
                            <span className="text-emerald-500">¡Copiado!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copiar diagnóstico</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
                <span className="text-[8px] text-slate-400 mt-0.5 px-1">{msg.ts}</span>
              </div>
            ))}

          {typing && (
            <div className="flex items-center gap-2 text-slate-400 text-[10px] p-1.5">
              <Bot className="w-3 h-3 animate-spin text-blue-500" />
              <span className="italic">NAPI está analizando con IA en Render...</span>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {(listening || speaking || voiceError) && (
          <div className={`px-3 py-1 text-[10px] font-bold shrink-0 flex items-center gap-1.5 ${
            voiceError ? 'bg-amber-500/15 text-amber-600' : 'bg-green-500/10 text-green-600'
          }`}>
            {voiceError ? voiceError : listening ? 'Escuchando... habla ahora' : 'Leyendo respuesta...'}
          </div>
        )}

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className={`p-2 border-t flex items-center gap-1.5 shrink-0 ${
            isDark ? 'bg-[#0f172a] border-slate-800' : 'bg-white border-slate-200'
          }`}
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={listening ? 'Escuchando...' : 'Escribe tu propuesta...'}
            className={`flex-1 px-3 py-1.5 rounded-xl text-xs border outline-none transition-colors ${
              isDark
                ? 'bg-[#131f33] border-slate-700 text-white placeholder-slate-500 focus:border-blue-400'
                : 'bg-slate-50 border-slate-200 text-[#0f2942] placeholder-slate-400 focus:border-[#0f2942]'
            }`}
          />
          <button
            type="button"
            onClick={iniciarDictadoVoz}
            title={listening ? 'Detener micrófono' : 'Dictar por voz'}
            aria-pressed={listening}
            className={`relative w-7 h-7 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
              listening
                ? 'text-green-500 border-green-500 bg-green-500/15'
                : 'text-red-500 border-red-500/60 bg-red-500/10'
            }`}
          >
            {listening && (
              <span className="absolute inset-0 rounded-xl border-2 border-green-500 animate-ping" />
            )}
            {listening ? <Mic className="w-3.5 h-3.5 animate-pulse" /> : <MicOff className="w-3.5 h-3.5" />}
          </button>
          <button
            type="submit"
            disabled={!input.trim() || typing}
            className="w-7 h-7 bg-[#0f2942] hover:bg-[#163a5c] disabled:opacity-50 text-white rounded-xl flex items-center justify-center shadow-xs shrink-0 transition-colors"
          >
            <Send className="w-3 h-3" />
          </button>
        </form>
      </div>
    </>
  );
};
