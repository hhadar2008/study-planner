// תרגום ממשק לאנגלית ולספרדית. כל שורה: עברית|English|Español
const T = `היום שלי|My day|Mi día
הגדרות|Settings|Ajustes
עוד|More|Más
שלום|Hello|Hola
היום|Today|Hoy
השבוע|This week|Esta semana
שבוע|Week|Semana
חודש|Month|Mes
שנה|Year|Año
לוח שנה|Calendar|Calendario
נקודות|Points|Puntos
הקבוצה שלי|My group|Mi grupo
חניית מחשבות|Thought parking|Aparcar ideas
עדכונים והודעות|Updates and messages|Novedades y mensajes
התנתקות|Sign out|Cerrar sesión
עריכת הפרופיל|Edit profile|Editar perfil
המשך עם Google|Continue with Google|Continuar con Google
התחברות עם Google|Sign in with Google|Iniciar sesión con Google
התחברות עם אימייל וסיסמה|Sign in with email and password|Entrar con correo y contraseña
או|or|o
שם פרטי|First name|Nombre
אימייל|Email|Correo
סיסמה|Password|Contraseña
כניסה|Log in|Entrar
שכחתי סיסמה|Forgot password|Olvidé mi contraseña
סקירה כללית של היום|Today's overview|Resumen de hoy
ספירה עולה (Flow)|Count up (Flow)|Cronómetro (Flow)
ספירה לאחור|Countdown|Cuenta atrás
התחילי ללמוד|Start studying|Empezar a estudiar
התחילי|Start|Empezar
קחי הפסקה עכשיו|Take a break now|Haz una pausa
משפט היום|Quote of the day|Frase del día
מוזיקה רגועה|Calm music|Música tranquila
מה ללמוד היום?|What to study today?|¿Qué estudiar hoy?
תכנון מבחן|Plan an exam|Planear examen
משימות להיום|Today's tasks|Tareas de hoy
הוספה|Add|Añadir
משימה|Task|Tarea
צעד קטן|Small step|Paso pequeño
שיעורי בית|Homework|Deberes
אירוע|Event|Evento
אירוע חדש|New event|Nuevo evento
אירועים קרובים|Upcoming events|Próximos eventos
עריכת משימה|Edit task|Editar tarea
שם המשימה|Task name|Nombre de la tarea
קטגוריה|Category|Categoría
לימוד|Study|Estudio
סיכום וכתיבה|Summaries and writing|Resúmenes y escritura
תרגול ומבחנים|Practice and exams|Práctica y exámenes
אישי|Personal|Personal
מנוחה ובריאות|Rest and health|Descanso y salud
צעדים קטנים (תת-משימות)|Small steps (subtasks)|Pasos pequeños (subtareas)
הוספת צעד קטן|Add a step|Añadir paso
שמירת שינויים|Save changes|Guardar cambios
שמירה|Save|Guardar
ביטול|Cancel|Cancelar
מחיקה|Delete|Eliminar
מחיקת משימה|Delete task|Eliminar tarea
סגירה|Close|Cerrar
שליחה|Send|Enviar
למשימות היום|To today's tasks|A las tareas de hoy
לצעד קטן|To a step|A un paso
מה עבר לך בראש?|What's on your mind?|¿Qué tienes en mente?
שם המבחן|Exam name|Nombre del examen
תאריך המבחן|Exam date|Fecha del examen
תאריך|Date|Fecha
ערכת צבעים|Color theme|Tema de color
בהיר|Light|Claro
כהה|Dark|Oscuro
לפי המכשיר|System|Según el dispositivo
צבע מוביל|Accent color|Color principal
גופן|Font|Fuente
גודל טקסט|Text size|Tamaño del texto
פינות|Corners|Esquinas
צפיפות|Density|Densidad
רקע|Background|Fondo
התראות|Notifications|Notificaciones
טיימר|Timer|Temporizador
משימות|Tasks|Tareas
קבוצות ופרטיות|Groups and privacy|Grupos y privacidad
חשבון|Account|Cuenta
גיבוי|Backup|Copia de seguridad
שינוי שם|Rename|Cambiar nombre
קוד הזמנה:|Invite code:|Código de invitación:
העתקת קוד|Copy code|Copiar código
העתקת קישור הזמנה|Copy invite link|Copiar enlace
עזיבת הקבוצה|Leave group|Salir del grupo
מחיקת הקבוצה|Delete group|Eliminar grupo
נקודות השבוע|Points this week|Puntos de la semana
ימי רצף|Day streak|Días seguidos
משימות היום|Tasks today|Tareas hoy`;

const KEY = "sp_lang";
const lang = localStorage.getItem(KEY) || "he";
const col = { en: 1, es: 2 }[lang];
const dict = new Map(T.split("\n").map((l) => l.split("|")).map((p) => [p[0], p[col]]));
// תוכן שהמשתמשות כתבו לא מתורגם
const SKIP = ".parking-text, .mt-title, .member-name, .task-title, textarea, script, style";
const ATTRS = ["placeholder", "title", "aria-label"];

function tr(value) {
  const hit = dict.get(value.trim().replace(/\s+/g, " "));
  return hit ? value.replace(value.trim(), hit) : null;
}
function translate(node) {
  if (node.nodeType === 3) {
    if (node.parentElement?.closest(SKIP)) return;
    const next = tr(node.nodeValue);
    if (next) node.nodeValue = next;
  } else if (node.nodeType === 1) {
    for (const a of ATTRS) {
      const next = node.hasAttribute(a) && tr(node.getAttribute(a));
      if (next) node.setAttribute(a, next);
    }
    node.childNodes.forEach(translate);
  }
}

// בורר השפה בהגדרות (במסך "מראה")
const picker = () => `<div id="langPicker" dir="ltr"><h3>Language / שפה / Idioma</h3><div class="seg seg-wrap">${[["he", "עברית"], ["en", "English"], ["es", "Español"]]
  .map(([v, l]) => `<button type="button" class="seg-btn ${v === lang ? "active" : ""}" aria-pressed="${v === lang}" data-lang="${v}">${l}</button>`)
  .join("")}</div></div>`;
function addPicker() {
  const body = document.getElementById("settingsBody");
  const isLook = body?.querySelector("[data-theme]");
  if (isLook && !document.getElementById("langPicker")) body.insertAdjacentHTML("afterbegin", picker());
}
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-lang]");
  if (!b?.closest("#langPicker")) return;
  localStorage.setItem(KEY, b.dataset.lang);
  location.reload();
});

if (col) {
  document.documentElement.lang = lang;
  document.documentElement.dir = "ltr";
  translate(document.body);
}
new MutationObserver((list) => {
  addPicker();
  if (!col) return;
  for (const m of list) {
    if (m.type === "childList") m.addedNodes.forEach(translate);
    else translate(m.target);
  }
}).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
