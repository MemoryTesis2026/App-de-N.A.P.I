// Normalización robusta de texto para comparar títulos de proyectos (sin tildes, signos ni siglas con puntos)
export const normalizeProjectText = (str) =>
  String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // Unir siglas con puntos como "N.A.P.I." -> "napi"
    .replace(/\b([a-z])\.(?=[a-z]\b)/g, '$1')
    .replace(/\b([a-z])\.(?=[a-z])/g, '$1')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MINOR_CONNECTORS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas',
  'de', 'del', 'al', 'en', 'con', 'por', 'para', 'sobre', 'mediante', 'a', 'y', 'e', 'o', 'u'
]);

/**
 * Detecta si el usuario está preguntando explícitamente si un proyecto/tesis ya existe o está registrado.
 */
export const isExistenceQuery = (rawQuery) => {
  const norm = normalizeProjectText(rawQuery);
  if (!norm) return false;
  return /\b(existe|existen|existia|registrado|registrada|archivado|archivada|indexado|indexada|subido|subida|guardado|guardada|catalogo|repositorio|base de datos|ya esta|ya hay|hay algun|hay alguna|se encuentra|tienen algun|tienen el proyecto|hicieron el proyecto|ya se hizo)\b/.test(
    norm
  );
};

/**
 * Detecta si el mensaje proviene de una solicitud de explicación o resumen (ej. botón "Consultar NAPI" en la ficha)
 * y NO de una consulta de existencia o validación de idea.
 */
export const isExplanationQuery = (rawQuery) => {
  const norm = normalizeProjectText(rawQuery);
  if (!norm || isExistenceQuery(rawQuery)) return false;
  return /^(explicame|explica|resumen de|resume|de que trata|hablame de|cual es la innovacion|analiza la innovacion)\b/.test(
    norm
  );
};

/**
 * Extrae el título candidato limpiando saludos y muletillas de preguntas ("¿Existe el proyecto X en el repositorio?").
 */
export const extractCandidateTitle = (rawQuery) => {
  const raw = String(rawQuery || '').trim();
  if (!raw) return '';

  // 1. Si el usuario puso el nombre entre comillas dobles, simples o españolas («...»), priorizar ese fragmento si tiene longitud útil
  const quotedMatch = raw.match(/["“”«'‘’]([^"“”»'‘’]{4,})["“”»'‘’]/);
  if (quotedMatch && quotedMatch[1]) {
    const normQuoted = normalizeProjectText(quotedMatch[1]);
    if (normQuoted.length >= 4) {
      return normQuoted;
    }
  }

  // 2. Limpiar saludos y frases interrogativas comunes alrededor del nombre del proyecto
  let cleaned = normalizeProjectText(raw);

  const leadingPatterns = [
    /^(hola|buenas|buenos dias|buenas tardes|buenas noches|oye|disculpa|estimado)\s+(napi\s*)?/,
    /^napi\s+/,
    /^(por favor\s+)?(me puedes decir|puedes decirme|quisiera saber|quiero saber|necesito saber|dime|indica|indicame|confirma|confirmame|verifica|verificame|busca|buscame|consulta|revisa|evalua|quiero evaluar la similitud de mi propuesta de tesis)\s+(si\s+)?/,
    /^(si\s+)?(acaso\s+)?(ya\s+)?(existe|existen|existia|se encuentra|esta|hay|tienen|aparece)\s+/,
    /^(registrado|registrada|archivado|archivada|indexado|indexada|subido|subida|guardado|guardada|en el repositorio|en el catalogo|en la base de datos|en inacap|en sede maipu)\s+/,
    /^(algun|alguna|el|la|un|una|este|esta)?\s*(proyecto de titulo|proyecto|tesis|memoria|trabajo de titulo|propuesta)\s*(llamado|llamada|titulado|titulada|con el nombre|de nombre|que se llama|que se llame|denominado|denominada)?\s*/
  ];

  let prev = '';
  while (cleaned && cleaned !== prev) {
    prev = cleaned;
    for (const pat of leadingPatterns) {
      cleaned = cleaned.replace(pat, '').trim();
    }
  }

  const trailingPatterns = [
    /\s+(ya\s+)?(existe|existen|esta registrado|esta registrada|esta archivado|esta en el repositorio|esta en la base de datos|o no)\s*$/,
    /\s+(en el repositorio|en el catalogo|en la base de datos|en supabase|en inacap|en sede maipu|de sede maipu|por favor|gracias)\s*$/
  ];

  prev = '';
  while (cleaned && cleaned !== prev) {
    prev = cleaned;
    for (const pat of trailingPatterns) {
      cleaned = cleaned.replace(pat, '').trim();
    }
  }

  return cleaned;
};

/**
 * Busca si el texto ingresado por el usuario contiene o coincide textualmente con un proyecto existente.
 */
export const findExactProjectMatch = (rawQuery, projects = []) => {
  if (!rawQuery || !Array.isArray(projects) || projects.length === 0) return null;

  const fullNorm = normalizeProjectText(rawQuery)
    .replace(/^(hola|oye|buenas)\s+napi\b\s*/, '')
    .trim();
  const candidateNorm = extractCandidateTitle(rawQuery);

  if (!fullNorm && !candidateNorm) return null;

  const preparedProjects = projects
    .filter((p) => p && (p.title || p.titulo || p.nombre))
    .map((p) => {
      const title = p.title || p.titulo || p.nombre || '';
      const normTitle = normalizeProjectText(title);
      const coreTokens = normTitle.split(' ').filter((w) => w.length > 1 && !MINOR_CONNECTORS.has(w));
      return { project: p, normTitle, coreTokens };
    })
    .filter((item) => item.normTitle.length >= 3)
    // Evaluar primero los títulos más largos y específicos para evitar colisiones parciales
    .sort((a, b) => b.normTitle.length - a.normTitle.length);

  // Pasada 1: Igualdad exacta con la consulta completa o el candidato limpio
  for (const { project, normTitle } of preparedProjects) {
    if (normTitle === fullNorm || (candidateNorm && normTitle === candidateNorm)) {
      return project;
    }
  }

  // Pasada 2: El título completo del proyecto aparece textualmente como frase completa dentro de la pregunta
  for (const { project, normTitle } of preparedProjects) {
    const wordCount = normTitle.split(' ').length;
    if (wordCount >= 2 || normTitle.length >= 6) {
      const phraseRegex = new RegExp(`(^|\\s)${escapeRegex(normTitle)}(\\s|$)`);
      if (phraseRegex.test(fullNorm) || (candidateNorm && phraseRegex.test(candidateNorm))) {
        return project;
      }
    }
  }

  // Pasada 3: Coincidencia textual completa de todas las palabras significativas del título (tolera omitir un "de"/"el")
  if (candidateNorm) {
    const candidateTokens = candidateNorm.split(' ').filter((w) => w.length > 1 && !MINOR_CONNECTORS.has(w));
    if (candidateTokens.length >= 3) {
      for (const { project, coreTokens } of preparedProjects) {
        if (coreTokens.length >= 3 && Math.abs(coreTokens.length - candidateTokens.length) <= 1) {
          const allProjectInCandidate = coreTokens.every((t) => candidateTokens.includes(t));
          const allCandidateInProject = candidateTokens.every((t) => coreTokens.includes(t));
          if (allProjectInCandidate && allCandidateInProject) {
            return project;
          }
        }
      }
    }
  }

  return null;
};

// Motor de análisis de similitud semántica y base de conocimientos de NAPI
export const analyzeThesisSimilarity = (inputTitle, inputSummary = '', inputTech = '', projects = []) => {
  // 1. Verificar primero si corresponde exactamente a un proyecto ya existente en el repositorio
  const exactProject = findExactProjectMatch(inputTitle, projects);
  if (exactProject) {
    return {
      similarityScore: 100,
      originalityScore: 0,
      status: 'existing_project',
      level: 'Proyecto Existente en Repositorio (100% Coincidencia)',
      badgeColor: '#EF4444',
      exactMatch: exactProject,
      topMatch: { project: exactProject, similarity: 100, matchedTokens: [] },
      matches: [{ project: exactProject, similarity: 100 }],
      tips: [
        `Sí, el proyecto "${exactProject.title}" (${exactProject.year}) YA EXISTE en el repositorio institucional de INACAP Sede Maipú.`,
        `Carrera: ${exactProject.career || 'INACAP Sede Maipú'} · Autores: ${Array.isArray(exactProject.authors) ? exactProject.authors.join(', ') : exactProject.authors || 'Estudiante INACAP'}.`,
        'Al estar ya registrado, debes plantear un título y alcance distintos o enfocar la solución en otra problemática.'
      ]
    };
  }

  const clean = (str) =>
    normalizeProjectText(str)
      .split(/\s+/)
      .filter((w) => w.length > 2);

  const stopWords = new Set([
    'para', 'como', 'sobre', 'este', 'esta', 'estos', 'estas', 'sistema', 'plataforma', 
    'aplicacion', 'desarrollo', 'implementacion', 'diseno', 'proyecto', 'tesis', 'titulo',
    'sede', 'maipu', 'inacap', 'chile', 'mediante', 'traves', 'usando', 'utilizando', 'con',
    'existe', 'existen', 'repositorio', 'registrado', 'catalogo', 'saber', 'quiero'
  ]);

  const cleanedCandidate = extractCandidateTitle(inputTitle) || inputTitle;
  const inputWords = clean(`${cleanedCandidate} ${inputSummary} ${inputTech}`).filter((w) => !stopWords.has(w));

  if (inputWords.length === 0) {
    return {
      similarityScore: 12,
      originalityScore: 88,
      status: 'high_originality',
      level: 'Alta Originalidad',
      matches: [],
      tips: [
        'Ingresa un título más detallado con tecnologías específicas para un cálculo semántico más preciso.',
        'Considera especificar el sector o problema concreto en Sede Maipú o la zona poniente de Santiago.'
      ]
    };
  }

  const scores = projects.map((p) => {
    const projectWords = clean(`${p.title} ${p.summary}`).filter((w) => !stopWords.has(w));
    
    // Calcular intersección de palabras clave
    const matchedTokens = [];
    inputWords.forEach((word) => {
      if (projectWords.includes(word)) {
        matchedTokens.push(word);
      }
    });

    // Ponderación de similitud
    const tokenScore = (matchedTokens.length / Math.max(inputWords.length, 3)) * 100;
    const combined = Math.min(Math.round(tokenScore), 96);

    return {
      project: p,
      similarity: combined,
      matchedTokens: Array.from(new Set(matchedTokens))
    };
  });

  // Ordenar por mayor coincidencia
  scores.sort((a, b) => b.similarity - a.similarity);

  const topMatch = scores[0];
  const maxSimilarity = topMatch ? topMatch.similarity : 10;
  // Similitud calibrada realista
  const finalSimilarity = Math.min(Math.max(maxSimilarity, 8), 94);
  const originalityScore = 100 - finalSimilarity;

  let level = 'Alta Originalidad (Aprobación Recomendada)';
  let status = 'high_originality';
  let badgeColor = '#10B981'; // Green

  if (finalSimilarity >= 65) {
    level = 'Alta Similitud (Riesgo de Duplicidad con Tesis Previas)';
    status = 'high_similarity';
    badgeColor = '#EF4444'; // Red
  } else if (finalSimilarity >= 35) {
    level = 'Similitud Moderada (Requiere Diferenciación Tecnológica)';
    status = 'moderate_similarity';
    badgeColor = '#F59E0B'; // Amber
  }

  // Generar recomendaciones personalizadas
  const tips = [];
  if (finalSimilarity >= 65) {
    tips.push(`Se detectó fuerte coincidencia con la tesis "${topMatch.project.title}" (${topMatch.project.year}).`);
    tips.push('Pivota el enfoque hacia otra industria (ej. Minería, Salud, Agroindustria 4.0 o Pymes locales).');
    tips.push('Incorpora tecnologías diferenciales: Edge AI, arquitectura Serverless, Ciberseguridad Zero-Trust o algoritmos de optimización propios.');
  } else if (finalSimilarity >= 35) {
    tips.push('La temática tiene precedentes válidos en Sede Maipú. Te sugerimos profundizar en la metodología y validación en terreno.');
    tips.push('Agrega componentes de telemetría en tiempo real o integración de modelos LLM locales para mayor impacto.');
    tips.push('Define métricas de impacto cuantitativo (ej. % de ahorro, reducción de latencia, tasa de falsos positivos).');
  } else {
    tips.push('¡Excelente propuesta! Es un tema con bajísima duplicidad en el histórico de INACAP Sede Maipú.');
    tips.push('Asegura la factibilidad técnica y los accesos a datos o laboratorios requeridos para el pilotaje.');
    tips.push('Recuerda redactar el marco teórico bajo la norma APA 7ma edición requerida por INACAP.');
  }

  const topMatches = scores.filter((s) => s.similarity >= 25).slice(0, 3);

  return {
    similarityScore: finalSimilarity,
    originalityScore,
    status,
    level,
    badgeColor,
    topMatch: topMatch && topMatch.similarity >= 25 ? topMatch : null,
    matches: topMatches,
    tips
  };
};

export const QUICK_PROMPTS = [
  {
    id: 'similitud',
    label: '🔍 Analizar idea de tesis',
    text: 'Quiero evaluar la similitud de mi propuesta de tesis: "Sistema de gestión hospitalaria con IA y React para centros médicos de Maipú"'
  },
  {
    id: 'ideas-inf',
    label: '💡 Ideas para Informática',
    text: '¿Qué temáticas innovadoras y poco exploradas recomiendas para Ingeniería en Informática en 2026?'
  },
  {
    id: 'ideas-auto',
    label: '🤖 Ideas para Automatización / Robótica',
    text: 'Recomiéndame ideas de proyectos de título para el área de Automatización y Robótica en Sede Maipú.'
  },
  {
    id: 'normativa',
    label: '📋 Estructura de Anteproyecto INACAP',
    text: '¿Cuáles son las secciones obligatorias que debe tener el documento de anteproyecto de título en INACAP?'
  }
];

export const NAPI_KNOWLEDGE_BASE = {
  greetings: [
    '¡Hola! Soy NAPI (Navegador de Archivos de Proyectos Institucionales), tu copiloto de titulación en INACAP Sede Maipú.',
    'Estoy entrenado con el histórico de proyectos de título de nuestra sede para ayudarte a diseñar una propuesta 100% original, viable y con alto impacto tecnológico.',
    '¿Tienes un título en mente o necesitas inspiración para tu carrera?'
  ],
  sectionsHelp: `Las secciones fundamentales del Anteproyecto de Título INACAP son:
1. **Portada Institucional y Datos Generales** (Carrera, Sede Maipú, Autores, Profesor Guía).
2. **Definición del Problema u Oportunidad** (Contexto real y justificación).
3. **Objetivos** (1 Objetivo General y 3-4 Objetivos Específicos medibles).
4. **Alcance y Limitaciones** (Qué incluye y qué queda fuera del desarrollo).
5. **Estado del Arte / Marco Teórico** (Revisión de soluciones existentes y tecnologías a usar).
6. **Metodología de Trabajo** (Scrum, Cascada, Design Thinking, etc.).
7. **Carta Gantt y Planificación de Sprints**.
8. **Presupuesto y Factibilidad Técnica/Económica**.`,
  careerIdeas: {
    'informatica': [
      '**Detección de Anomalías en Redes Industriales** con autoencoders en microcontroladores Edge.',
      '**Sistema RAG (Retrieval-Augmented Generation)** privado para asistencia a pacientes crónicos en CESFAM de Maipú.',
      '**Plataforma de Trazabilidad Logística con Smart Contracts** para cooperativas agrícolas de la Región Metropolitana.',
      '**Visión Computacional para Inspección de Soldaduras** en líneas de producción automatizadas.'
    ],
    'automatizacion': [
      '**Gemelo Digital de una celda de manufactura flexible** integrada con PLC Siemens y software Ignition SCADA.',
      '**Robot móvil autónomo (AMR) con navegación SLAM LiDAR** para transporte de insumos en bodegas de Maipú.',
      '**Sistema de control predictivo multivariable (MPC)** para optimización de tratamiento de aguas residuales.'
    ]
  }
};
