const supabaseClient = window.ruangujiSupabase;
const textarea = document.getElementById("bulkQuestions");
const letters = ["A", "B", "C", "D"];
const settingsFields = {
  name: document.getElementById("examNameInput"),
  subject: document.getElementById("subjectInput"),
  className: document.getElementById("classInput"),
  date: document.getElementById("dateInput")
};
let loadedQuestions = [];

function todayLocal() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function showStatus(id, message, error = false) {
  const element = document.getElementById(id);
  element.textContent = message;
  element.classList.toggle("error", error);
}
function setExamLinks() {
  document.querySelectorAll('a[href^="ruanguji.html"]').forEach(link => { link.href = "ruanguji.html"; });
}
function parseQuestions() {
  const lines = textarea.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const questions = [];
  const errors = [];
  lines.forEach((line, index) => {
    const columns = line.split("|").map(value => value.trim());
    if (columns.length !== 6 || columns.some(value => !value)) {
      errors.push("Baris " + (index + 1) + ": isi pertanyaan, 4 opsi, dan kunci jawaban.");
      return;
    }
    const answer = letters.indexOf(columns[5].toUpperCase());
    if (answer < 0) {
      errors.push("Baris " + (index + 1) + ": kunci jawaban harus A, B, C, atau D.");
      return;
    }
    questions.push({ t: columns[0], o: columns.slice(1, 5), a: answer, position: questions.length + 1 });
  });
  return { questions, errors };
}
function displayQuestions(questions) {
  loadedQuestions = questions;
  textarea.value = questions.map(q => [q.t, ...q.o, letters[q.a]].join(" | ")).join("\n");
  document.getElementById("questionCount").textContent = questions.length + " soal aktif";
}
function applyExam(exam) {
  if (!exam) return false;
  settingsFields.name.value = exam.name || "";
  settingsFields.subject.value = exam.subject || "";
  settingsFields.className.value = exam.className || "";
  settingsFields.date.value = exam.date || todayLocal();
  displayQuestions((exam.questions || []).map(q => ({ t: q.t, o: q.o, a: q.a, position: q.position })));
  return true;
}
async function loadCloudExam() {
  const { data, error } = await supabaseClient.rpc("ruanguji_get_active_exam");
  if (error) throw error;
  if (!data) {
    let draftQuestions = [];
    let draftSettings = {};
    try { draftQuestions = JSON.parse(localStorage.getItem("ruanguji-questions") || "[]"); } catch {}
    try { draftSettings = JSON.parse(localStorage.getItem("ruanguji-settings") || "{}"); } catch {}
    settingsFields.name.value = draftSettings.name || "Ujian Harian";
    settingsFields.subject.value = draftSettings.subject || "Matematika";
    settingsFields.className.value = draftSettings.className || "Kelas X";
    settingsFields.date.value = draftSettings.date || todayLocal();
    displayQuestions(draftQuestions);
    showStatus("adminStatus", draftQuestions.length
      ? "Draft soal lokal ditemukan. Periksa, lalu simpan untuk mengirim ke Supabase."
      : "Belum ada ujian di database. Isi informasi dan soal, lalu simpan.");
    return;
  }
  const { data: rows, error: questionError } = await supabaseClient.from("ruanguji_questions")
    .select("position,question_text,options,correct_index").eq("exam_id", data.id).order("position");
  if (questionError) throw questionError;
  data.questions = (rows || []).map(row => ({ t: row.question_text, o: row.options, a: row.correct_index, position: row.position }));
  applyExam(data);
}
async function saveCloudExam() {
  if (!supabaseClient) throw new Error("Supabase belum dikonfigurasi. Isi URL dan anon/publishable key di supabase-config.js.");
  const parsed = parseQuestions();
  if (parsed.errors.length) throw new Error(parsed.errors.join(" "));
  if (!parsed.questions.length) throw new Error("Masukkan setidaknya satu soal.");
  const settings = {
    name: settingsFields.name.value.trim(),
    subject: settingsFields.subject.value.trim(),
    className: settingsFields.className.value.trim(),
    date: settingsFields.date.value,
    durationSeconds: 600
  };
  if (!settings.name || !settings.subject || !settings.className || !settings.date) throw new Error("Lengkapi nama ujian, mata pelajaran, kelas, dan tanggal.");
  const { data, error } = await supabaseClient.rpc("ruanguji_save_exam", {
    p_exam: settings,
    p_questions: parsed.questions.map(q => ({ position: q.position, t: q.t, o: q.o, a: q.a }))
  });
  if (error) throw error;
  await loadCloudExam();
  setExamLinks();
}

settingsFields.name.value = "Ujian Harian";
settingsFields.subject.value = "Matematika";
settingsFields.className.value = "Kelas X";
settingsFields.date.value = todayLocal();
displayQuestions([]);

document.getElementById("adminLoginForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!supabaseClient) {
    document.getElementById("loginStatus").textContent = "Isi URL dan anon/publishable key di supabase-config.js terlebih dahulu.";
    return;
  }
  const email = document.getElementById("adminUsername").value.trim();
  const password = document.getElementById("adminPassword").value;
  const button = event.submitter;
  button.disabled = true;
  try {
    const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) throw error;
    const { data: isAdmin, error: adminError } = await supabaseClient.rpc("ruanguji_is_admin");
    if (adminError || !isAdmin) throw new Error("Akun ini belum didaftarkan sebagai admin Supabase.");
    await loadCloudExam();
    await loadCloudResults();
    document.getElementById("adminLogin").classList.add("hide");
    document.getElementById("adminPanel").classList.remove("hide");
  } catch (error) {
    let message = error.message;
    const code = error.code || "";
    if (code === "invalid_credentials" || /invalid login credentials/i.test(message)) {
      message = "Email atau password salah. Periksa kredensial akun yang dibuat di Supabase Authentication.";
    } else if (code === "email_not_confirmed" || /email not confirmed/i.test(message)) {
      message = "Email admin belum dikonfirmasi. Konfirmasi email di Supabase Authentication atau nonaktifkan konfirmasi email untuk proyek ini.";
    } else if (/ruanguji_is_admin|ruanguji_admins/i.test(message) || /ruanguji_admins/i.test(message)) {
      message = "Schema Supabase belum lengkap. Jalankan seluruh supabase-schema.sql, lalu tambahkan user admin.";
    }
    document.getElementById("loginStatus").textContent = "Login Supabase gagal: " + message;
  } finally {
    button.disabled = false;
  }
});

async function handleSave() {
  try {
    await saveCloudExam();
    showStatus("adminStatus", "Ujian dan bank soal berhasil disimpan ke Supabase.");
    showStatus("settingsStatus", "Informasi ujian berhasil disimpan ke Supabase.");
  } catch (error) {
    showStatus("adminStatus", error.message, true);
    showStatus("settingsStatus", error.message, true);
  }
}
document.getElementById("saveSettings").addEventListener("click", handleSave);
document.getElementById("saveQuestions").addEventListener("click", handleSave);
document.getElementById("loadQuestions").addEventListener("click", async () => {
  try { await loadCloudExam(); showStatus("adminStatus", "Data ujian berhasil dimuat dari Supabase."); }
  catch (error) { showStatus("adminStatus", error.message, true); }
});
document.getElementById("resetQuestions").addEventListener("click", () => {
  displayQuestions([]);
  textarea.value = "";
  showStatus("adminStatus", "Daftar soal dikosongkan. Tempel soal baru lalu simpan.");
});

function renderCloudResults(records) {
  const body = document.getElementById("resultsBody");
  body.replaceChildren();
  if (!records.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 5;
    cell.textContent = "Belum ada hasil ujian di Supabase.";
    row.appendChild(cell);
    body.appendChild(row);
    return;
  }
  records.forEach(record => {
    const row = document.createElement("tr");
    [record.student_name, record.attendance_number, new Date(record.submitted_at).toLocaleString("id-ID"), record.score + "%"].forEach(value => {
      const cell = document.createElement("td"); cell.textContent = value; row.appendChild(cell);
    });
    const cell = document.createElement("td");
    const details = document.createElement("details");
    const summary = document.createElement("summary"); summary.textContent = "Lihat " + record.total_questions + " soal";
    const list = document.createElement("ol");
    (record.ruanguji_submission_answers || []).sort((a, b) => a.position - b.position).forEach(answer => {
      const item = document.createElement("li");
      const chosen = answer.selected_index === null ? "Tidak dijawab" : letters[answer.selected_index] + ". " + answer.options[answer.selected_index];
      const correct = letters[answer.correct_index] + ". " + answer.options[answer.correct_index];
      item.textContent = answer.question_text + " — Jawaban siswa: " + chosen + " — Kunci: " + correct + (answer.is_correct ? " (Benar)" : " (Salah)");
      list.appendChild(item);
    });
    details.append(summary, list); cell.appendChild(details); row.appendChild(cell); body.appendChild(row);
  });
}
async function loadCloudResults() {
  const { data, error } = await supabaseClient.from("ruanguji_submissions")
    .select("id,student_name,attendance_number,correct_count,total_questions,score,submitted_at,ruanguji_submission_answers(position,question_text,options,selected_index,correct_index,is_correct)")
    .order("submitted_at", { ascending: false });
  if (error) throw error;
  window.ruangujiCloudResults = data || [];
  renderCloudResults(window.ruangujiCloudResults);
  showStatus("resultsStatus", window.ruangujiCloudResults.length + " hasil dimuat dari Supabase.");
}

document.getElementById("exportResults").addEventListener("click", () => {
  const records = window.ruangujiCloudResults || [];
  if (!records.length) { showStatus("resultsStatus", "Belum ada hasil untuk diunduh.", true); return; }
  const escapeCsv = value => '"' + String(value ?? "").replace(/"/g, '""') + '"';
  const rows = [["Nama", "Nomor absen", "Nilai", "Benar", "Total", "Waktu", "Rincian jawaban"]];
  records.forEach(record => {
    const detail = (record.ruanguji_submission_answers || []).sort((a, b) => a.position - b.position).map(answer => {
      const student = answer.selected_index === null ? "Kosong" : letters[answer.selected_index] + ": " + answer.options[answer.selected_index];
      return answer.position + ". " + answer.question_text + " | Jawaban: " + student + " | Kunci: " + letters[answer.correct_index] + ": " + answer.options[answer.correct_index];
    }).join("\n");
    rows.push([record.student_name, record.attendance_number, record.score + "%", record.correct_count, record.total_questions, new Date(record.submitted_at).toLocaleString("id-ID"), detail]);
  });
  const url = URL.createObjectURL(new Blob(["\uFEFF" + rows.map(row => row.map(escapeCsv).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = "hasil-ujian-ruanguji.csv"; link.click(); URL.revokeObjectURL(url);
});



