import { sendN8nEvent } from './n8nService';
import { askGeminiTutor, hasGeminiKey, getLastGeminiError, TutorLanguage } from './geminiService';
import { db } from './mockDatabase';

const LANG_KEY = 'eduflow_ai_lang';
export function getTutorLanguage(): TutorLanguage {
  try {
    const v = localStorage.getItem(LANG_KEY);
    return v === 'en' || v === 'ar' ? v : 'auto';
  } catch {
    return 'auto';
  }
}
export function setTutorLanguage(l: TutorLanguage) {
  try { localStorage.setItem(LANG_KEY, l); } catch { /* ignore */ }
}

export interface TutorStudent {
  id: string;
  full_name: string;
  grade_level?: string;
}

/**
 * One place for the AI tutor, used by the floating chatbot and the student page.
 * 1) n8n agent (only counts when it is a REAL agent reply: it must carry a conversation_id;
 *    the workflow's canned "agent error" welcome text has none and is ignored),
 * 2) direct Gemini with the conversation history,
 * 3) an honest error message (never a fake welcome that looks like an answer).
 */
export async function askTutor(student: TutorStudent, question: string): Promise<{ text: string; ok: boolean }> {
  // History BEFORE the new question was added by db.sendAiMessage
  const all = db.getAiMessages(student.id);
  const history = all
    .slice(0, -2) // drop the question + placeholder reply just added
    .map((m) => ({ sender: m.sender as 'user' | 'assistant', message: m.message }));

  const language = getTutorLanguage();
  // Only an explicit language choice adds an instruction; "auto" lets the agent follow the user's language.
  const langNote = language === 'en' ? '\n\n(Reply in English.)' : language === 'ar' ? '\n\n(Reply in Arabic, keep technical terms in English.)' : '';

  try {
    const res = await sendN8nEvent('ai_tutor_chat', {
      question: question + langNote,
      language,
      grade: student.grade_level || 'Preparatory stage',
      student_name: student.full_name,
      student_id: student.id,
      conversation_id: `student-${student.id}`,
    });
    const body = res.data?.data || res.data;
    const reply = body?.reply;
    if (res.success && reply && body?.conversation_id) return { text: String(reply), ok: true };
  } catch (err) {
    console.info('n8n AI agent unavailable:', err);
  }

  try {
    const answer = await askGeminiTutor(question, student.grade_level || 'Preparatory stage', history, language);
    if (answer) return { text: answer, ok: true };
  } catch (err) {
    console.warn('Gemini tutor error', err);
  }

  const why = !hasGeminiKey()
    ? 'The Gemini API key is not configured (VITE_GEMINI_API_KEY).'
    : `Could not reach the Gemini model (${getLastGeminiError() || 'unknown reason'}).`;
  return { text: `⚠️ The AI Tutor is unavailable right now. ${why} Please try again shortly.`, ok: false };
}
