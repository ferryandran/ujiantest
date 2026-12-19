const defaultQs = [
  { t: "Jika 2x + 5 = 13, berapakah nilai x?", o: ["3", "4", "5", "9"], a: 1 },
  { t: "Manakah bentuk sederhana dari 3(x + 2)?", o: ["3x + 2", "x + 6", "3x + 6", "5x"], a: 2 },
  { t: "Jika x − 7 = 10, maka nilai x adalah …", o: ["3", "17", "−3", "70"], a: 1 },
  { t: "Nilai y dari 4y = 28 adalah …", o: ["6", "7", "8", "24"], a: 1 },
  { t: "Jika 2x − 4 = 8, berapakah x?", o: ["2", "4", "6", "12"], a: 2 }
];
const supabaseClient = window.ruangujiSupabase;
let transferredData = null;
try {
  const raw = new URLSearchParams(location.hash.slice(1)).get("data");
  transferredData = raw ? JSON.parse(raw) : null;
} catch { transferredData = null; }
if (transferredData && Array.isArray(transferredData.questions)) {
  localStorage.setItem("ruanguji-questions", JSON.stringify(transferredData.questions));
  if (transferredData.settings) localStorage.setItem("ruanguji-settings", JSON.stringify(transferredData.settings));
  history.replaceState(null, "", location.pathname + location.search);
}
let qs = transferredData?.questions || JSON.parse(localStorage.getItem("ruanguji-questions") || "null") || defaultQs;
let examId = null;
let examSettings = transferredData?.settings || JSON.parse(localStorage.getItem("ruanguji-settings") || "null") || {};
let at = 0;
let ans = {};
let secs = 600;
let focus = 0;
let started = false;
let finished = false;
let submitting = false;
let finishPromise = null;
let cloudSaved = false;
let participant = { name: "", number: "" };
let pendingAnswers = [];

const qel = document.getElementById("question");
const nums = document.getElementById("numbers");
const login = document.getElementById("login");
const quiz = document.getElementById("quiz");
const defaultExamSeconds = 600;
document.querySelector(".live").lastChild.nodeValue = supabaseClient ? "Terhubung ke Supabase" : "Mode demo lokal";

function applyExamSettings(settings) {
  examSettings = settings || {};
  document.getElementById("examTitle").textContent = examSettings.name || "Persamaan Linear";
  document.getElementById("classTag").textContent = [examSettings.subject || "Matematika", examSettings.className || "Kelas X"].join(" · ").toUpperCase();
  document.getElementById("examQuestionCount").textContent = qs.length;
  document.getElementById("examDate").textContent = examSettings.date
    ? new Date(examSettings.date + "T00:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })
    : "";
  secs = examSettings.durationSeconds || defaultExamSeconds;
  document.getElementById("timer").textContent = String(Math.floor(secs / 60)).padStart(2, "0") + ":" + String(secs % 60).padStart(2, "0");
}
applyExamSettings(examSettings);

async function loadActiveExam() {
  if (!supabaseClient) return false;
  const { data, error } = await supabaseClient.rpc("ruanguji_get_active_exam");
  if (error) throw error;
  if (!data || !Array.isArray(data.questions) || !data.questions.length) throw new Error("Belum ada ujian aktif di Supabase.");
  examId = data.id;
  qs = data.questions.map(q => ({ t: q.t, o: q.o, position: q.position, id: q.id }));
  applyExamSettings(data);
  return true;
}

function draw() {
  const q = qs[at];
  const answered = Object.keys(ans).filter(index => Number(index) >= 0 && Number(index) < qs.length && ans[index] !== undefined).length;
  document.getElementById("answeredCount").textContent = answered + " dari " + qs.length + " soal";
  document.getElementById("progress").style.width = (100 * answered / qs.length) + "%";
  qel.innerHTML = '<div class="qmeta">SOAL ' + (at + 1) + ' DARI ' + qs.length + '</div><div class="question">' + q.t + '</div><div class="answers">' + q.o.map((v, i) => '<div class="answer ' + (ans[at] === i ? "selected" : "") + '" data-i="' + i + '"><span class="letter">' + String.fromCharCode(65 + i) + '</span><span>' + v + '</span></div>').join("") + '</div>';
  qel.querySelectorAll(".answer").forEach(el => el.onclick = () => {
    ans[at] = +el.dataset.i;
    localStorage.setItem("ruanguji-answers", JSON.stringify(ans));
    draw();
  });
  document.getElementById("prev").disabled = at === 0;
  document.getElementById("next").textContent = at === qs.length - 1 ? "Kumpulkan ujian" : "Selanjutnya →";
  nums.innerHTML = qs.map((_, i) => '<div class="num ' + (i === at ? "current" : ans[i] !== undefined ? "done" : "") + '" data-n="' + i + '">' + (i + 1) + '</div>').join("");
  nums.querySelectorAll(".num").forEach(el => el.onclick = () => { at = +el.dataset.n; draw(); });
}

function startExam(name, number) {
  participant = { name, number };
  ans = {};
  localStorage.removeItem("ruanguji-answers");
  document.getElementById("studentDisplay").textContent = name;
  document.getElementById("numberDisplay").textContent = number;
  document.getElementById("avatar").textContent = name.trim().charAt(0).toUpperCase();
  login.classList.add("hide");
  quiz.classList.remove("hide");
  started = true;
  draw();
}

document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  const name = document.getElementById("studentName").value.trim();
  const number = document.getElementById("studentNumber").value.trim();
  if (!name || !number || Number(number) < 1) return;
  const button = event.submitter;
  const status = document.getElementById("loginStatus");
  status.textContent = "";
  button.disabled = true;
  try {
    if (supabaseClient) await loadActiveExam();
    startExam(name, number);
  } catch (error) {
    status.textContent = "Ujian belum bisa dimulai: " + (error?.message || "Terjadi kesalahan saat memuat ujian.");
  } finally {
    button.disabled = false;
  }
});

document.getElementById("prev").onclick = () => { if (at > 0) { at--; draw(); } };
document.getElementById("next").onclick = () => at < qs.length - 1 ? (at++, draw()) : finish();
document.getElementById("retrySubmit").addEventListener("click", sendCloudResult);

async function sendCloudResult() {
  if (!supabaseClient || !examId || submitting) return;
  submitting = true;
  const button = document.getElementById("retrySubmit");
  button.disabled = true;
  document.getElementById("note").textContent = "Menyimpan hasil ke database…";
  try {
    const { data, error } = await supabaseClient.rpc("ruanguji_submit_exam", {
      p_exam_id: examId,
      p_student_name: participant.name,
      p_attendance_number: participant.number,
      p_answers: pendingAnswers
    });
    if (error) throw error;
    document.getElementById("score").textContent = data.correct_count + "/" + data.total_questions;
    document.getElementById("note").textContent = "Nilai: " + Math.round(Number(data.score)) + " · Hasil tersimpan di Supabase.";
    cloudSaved = true;
    document.getElementById("resultLink").classList.add("hide");
    button.classList.add("hide");
  } catch (error) {
    document.getElementById("note").textContent = "Gagal menyimpan ke Supabase: " + error.message;
    button.classList.remove("hide");
  } finally {
    submitting = false;
    button.disabled = false;
  }
}

function finish() {
  if (finishPromise) return finishPromise;
  if (finished) return Promise.resolve();
  finished = true;
  quiz.classList.add("hide");
  document.getElementById("result").classList.remove("hide");
  document.getElementById("studentResult").textContent = participant.name + " · Absen " + participant.number;
  pendingAnswers = qs.map((q, index) => ({
    position: q.position || index + 1,
    selected_index: ans[index] === undefined ? null : ans[index]
  }));
  finishPromise = (async () => {
    if (supabaseClient && examId) {
      document.getElementById("score").textContent = "…";
      document.getElementById("retrySubmit").classList.remove("hide");
      await sendCloudResult();
      localStorage.removeItem("ruanguji-answers");
      return;
    }
    const correct = qs.reduce((sum, q, index) => sum + (ans[index] === q.a ? 1 : 0), 0);
    const percent = Math.round(correct / qs.length * 100);
    document.getElementById("score").textContent = correct + "/" + qs.length;
    document.getElementById("note").textContent = "Nilai: " + percent + " · Mode demo lokal.";
    document.getElementById("resultLink").classList.add("hide");
    const record = {
      id: Date.now() + "-" + Math.random().toString(36).slice(2),
      name: participant.name, number: participant.number, score: percent, correct, total: qs.length,
      submittedAt: new Date().toISOString(),
      questions: qs.map((q, index) => ({ text: q.t, options: q.o, correct: q.a, selected: ans[index] === undefined ? null : ans[index] }))
    };
    document.getElementById("retrySubmit").classList.add("hide");
    localStorage.removeItem("ruanguji-answers");
  })();
  return finishPromise;
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden && started && !finished) {
    focus++;
    document.getElementById("focus").textContent = focus + " kali";
    finish();
  }
});
setInterval(() => {
  if (!started || finished) return;
  if (secs <= 0) { finish(); return; }
  secs--;
  const timer = document.getElementById("timer");
  timer.textContent = String(Math.floor(secs / 60)).padStart(2, "0") + ":" + String(secs % 60).padStart(2, "0");
  if (secs < 60) timer.classList.add("warn");
}, 1000);
document.documentElement.addEventListener("mouseleave", async event => {
  if (event.relatedTarget !== null) return;
  if (started && !finished) await finish();
  else if (finishPromise) await finishPromise;
  if (supabaseClient && examId && !cloudSaved) return;
  localStorage.removeItem("ruanguji-answers");
  window.location.reload();
});



