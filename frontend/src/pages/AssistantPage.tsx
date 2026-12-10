import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Bot,
  Calculator,
  Database,
  Send,
  Sparkles,
} from "lucide-react";
import { api } from "../api/client";
import type { AssistantChatResponse } from "../types";
import { PageIntro } from "../components/common/PageIntro";

interface MessageItem {
  id: number;
  sender: "user" | "assistant";
  text: string;
  response?: AssistantChatResponse;
}

const STARTER_CHIPS = [
  "Which medicines may run out this week?",
  "Which hospitals have surplus paracetamol?",
  "Which batches are expiring?",
  "What should we procure urgently?",
  "Which facilities need immediate attention?",
  "What happens if demand increases by 20%?",
  "Summarise today's supply-chain risks.",
];

export function AssistantPage() {
  const navigate = useNavigate();
  const [messages, setMessages] = useState<MessageItem[]>([
    {
      id: 1,
      sender: "assistant",
      text: "Welcome to the MediSupply AI Assistant. Every answer below is computed directly from live database records and forecasting models—separating verified facts, calculated predictions, and suggested next actions.",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [contextMedId, setContextMedId] = useState<number | null>(null);
  const [contextMedName, setContextMedName] = useState<string | null>(null);
  const [contextFacId, setContextFacId] = useState<number | null>(null);

  const sendQuestion = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || loading) return;

    setMessages((prev) => [...prev, { id: Date.now(), sender: "user", text: trimmed }]);
    setInput("");
    setLoading(true);
    try {
      const res = await api.askAssistant({
        question: trimmed,
        context_medicine_id: contextMedId,
        context_facility_id: contextFacId,
      });
      if (res.context.medicine_id) {
        setContextMedId(res.context.medicine_id);
        setContextMedName(res.context.medicine_name);
      }
      if (res.context.facility_id) {
        setContextFacId(res.context.facility_id);
      }
      setMessages((prev) => [
        ...prev,
        { id: Date.now() + 1, sender: "assistant", text: res.answer, response: res },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          sender: "assistant",
          text: err instanceof Error ? err.message : "Assistant request failed.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  return (
    <div className="space-y-6">
      <PageIntro
        title="MediSupply AI Assistant"
        purpose="Ask supply-chain questions in plain English and get answers backed directly by live hospital inventory numbers and transparent math."
        whyItMatters="Lets any staff member quickly investigate low stock, expiring batches, or surplus transfers without manually checking multiple tables."
        nextStepHint="Click one of the sample questions below or type your own question (for example: 'Which hospital has extra ephedrine or insulin?')."
      />

      <div className="flex flex-col overflow-hidden rounded-xl border border-clinical-border bg-white shadow-sm">
        {contextMedName && (
          <div className="flex items-center justify-between border-b border-brand-100 bg-brand-50 px-5 py-2 text-xs text-brand-900">
            <span>
              Follow-up context: <strong>{contextMedName}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setContextMedId(null);
                setContextMedName(null);
                setContextFacId(null);
              }}
              className="font-semibold text-brand-700 hover:underline"
            >
              Clear context
            </button>
          </div>
        )}

        <div className="max-h-[480px] min-h-[320px] space-y-4 overflow-y-auto p-5" role="log" aria-live="polite" aria-label="Assistant conversation">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.sender === "user" ? "items-end" : "items-start"}`}
            >
              <div
                className={`max-w-3xl rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                  m.sender === "user"
                    ? "bg-midnight text-white"
                    : "border border-clinical-border bg-canvas text-ink"
                }`}
              >
                <div className="flex items-start gap-2">
                  {m.sender === "assistant" && (
                    <Bot className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
                  )}
                  <p>{m.text}</p>
                </div>

                {m.response && (
                  <div className="mt-3 space-y-2.5 border-t border-clinical-border pt-2.5">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-brand-700">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      {m.response.engine_mode === "external_llm_grounded"
                        ? "External LLM Summarizing Grounded Data"
                        : "Deterministic Grounded Intelligence Engine"}
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      {m.response.observed_data.length > 0 && (
                        <div className="rounded-lg border border-clinical-border bg-white p-3 text-[11px]">
                          <div className="flex items-center gap-1 font-semibold text-ink">
                            <Database className="h-3 w-3 text-muted" aria-hidden="true" />
                            Database Facts
                          </div>
                          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted">
                            {m.response.observed_data.map((d, i) => (
                              <li key={i}>{d}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {m.response.calculated_predictions.length > 0 && (
                        <div className="rounded-lg border border-clinical-border bg-white p-3 text-[11px]">
                          <div className="flex items-center gap-1 font-semibold text-ink">
                            <Calculator className="h-3 w-3 text-brand-600" aria-hidden="true" />
                            Calculated Predictions
                          </div>
                          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted">
                            {m.response.calculated_predictions.map((c, i) => (
                              <li key={i}>{c}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    {m.response.proposed_actions.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {m.response.proposed_actions.map((act) => (
                          <button
                            key={act.label}
                            type="button"
                            onClick={() => navigate(act.route)}
                            className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-700"
                          >
                            {act.label}
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
          {loading && (
            <p className="text-xs italic text-muted">
              Querying live inventory, forecasts, and transfer rules...
            </p>
          )}
        </div>

        <div className="border-t border-clinical-border bg-canvas px-5 py-3">
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
            Suggested Questions
          </p>
          <div className="flex flex-wrap gap-1.5">
            {STARTER_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={loading}
                onClick={() => void sendQuestion(chip)}
                className="rounded-full border border-clinical-border bg-white px-3 py-1 text-[11px] font-medium text-ink hover:border-brand-600 hover:text-brand-700"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 border-t border-clinical-border px-5 py-3"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask MediSupply AI a supply-chain question..."
            aria-label="Ask MediSupply AI question"
            className="flex-1 rounded-lg border border-clinical-border px-3.5 py-2 text-xs focus:border-brand-600 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            Ask AI Assistant
          </button>
        </form>
      </div>
    </div>
  );
}
