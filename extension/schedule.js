const lessonGroups = [
  ["morningLessonTimeSets", "早上"],
  ["forenoonLessonTimeSets", "上午"],
  ["afternoonLessonTimeSets", "下午"],
  ["eveningLessonTimeSets", "晚上"],
];
const weekdays = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];

function schoolDate(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const check = new Date(value + "T00:00:00Z");
    if (!Number.isNaN(check.valueOf()) && check.toISOString().startsWith(value + "T")) return value;
    throw new Error("课表日期无效");
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(value);
  const part = type => parts.find(item => item.type === type).value;
  return [part("year"), part("month"), part("day")].join("-");
}

function displayTime(value) {
  const time = String(value ?? "").trim();
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(time);
  return match ? match[1].padStart(2, "0") + ":" + match[2] : time;
}

export function readScheduleDay(table, value = new Date()) {
  const date = schoolDate(value);
  const dayIndex = (new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7;
  const result = { date, weekday: weekdays[dayIndex], status: "no-schedule", lessons: [] };
  if (!table) return result;
  if (typeof table !== "object" || Array.isArray(table)) throw new Error("课表格式已变更");
  const days = table.weekDays ?? [];
  if (!Array.isArray(days)) throw new Error("课表格式已变更");
  const publishedDays = String(table.days ?? "").split(",").map(x => x.trim()).filter(Boolean);
  if (!days.length && !publishedDays.length) return result;
  result.status = "no-classes";
  if (publishedDays.length && !publishedDays.includes(String(dayIndex))) return result;
  const selected = days.find(day => String(day.day) === String(dayIndex));
  if (!selected) return result;
  for (const [group, label] of lessonGroups) {
    const slots = selected[group] || [];
    for (const [index, slot] of slots.entries()) {
      const timeConfig = table[group]?.[index] ?? days[0]?.[group]?.[index] ?? {};
      for (const item of slot.teachList || []) {
        if (!item.courseId) continue;
        result.lessons.push({
          title: String(item.courseName || item.customCourseName || "未命名课程"),
          start: displayTime(slot.startTime || timeConfig.startTime),
          end: displayTime(slot.endTime || timeConfig.endTime),
          teacher: String(item.teacherName || ""),
          room: String(item.classRoomName || ""),
          period: label + "第" + (index + 1) + "节"
        });
      }
    }
  }
  if (result.lessons.length) result.status = "ok";
  return result;
}

// get(path) reads the current student's session and returns the gateway's data payload.
export async function fetchSchedule({ get, studentId, campusId, termId }, date = new Date()) {
  if (studentId == null || studentId === "" || campusId == null || campusId === "") {
    throw new Error("未能读取学生或校区信息，请重新连接伴学邦。");
  }
  const localDate = schoolDate(date);
  const terms = await get("/gateway/platform/business/common/term?" + new URLSearchParams({ studentId }));
  if (!Array.isArray(terms)) throw new Error("未能读取学期列表");
  const start = term => String(term.beginDate || "").slice(0, 10);
  const end = term => String(term.endDate || "").slice(0, 10);
  const contains = term => (!start(term) || start(term) <= localDate) && (!end(term) || end(term) >= localDate);
  const term = termId != null && termId !== ""
    ? terms.find(item => String(item.id) === String(termId))
    : terms.find(item => start(item) && end(item) && contains(item)) || terms.find(item => item.status) || terms[0];
  const emptyDay = readScheduleDay(null, localDate);
  if (!term) return { ...emptyDay, status: "no-term", termId: null };
  const info = { termId: term.id, termStart: start(term), termEnd: end(term), termName: String(term.termName || "") };
  if (!contains(term)) return { ...emptyDay, ...info, status: "outside-term" };
  const query = new URLSearchParams({ campusId, termId: term.id });
  const path = "/gateway/arrange-course/courseTable/student/" + encodeURIComponent(studentId) + "/getSchemeTable/teach?" + query;
  const table = await get(path);
  return { ...readScheduleDay(table, localDate), ...info };
}
