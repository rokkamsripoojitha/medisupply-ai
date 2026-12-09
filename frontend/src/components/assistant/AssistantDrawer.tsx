import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Bot,
  Calculator,
  Database,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../../api/client";
import type { AssistantChatResponse } from "../../types";

interface MessageItem {
  id: number;
  sender: "user" | "assistant";
  text: string;
  response?: AssistantChatResponse;
}

const STARTER_CHIPS = [
  "Which medicines are most likely to run out this week?",
  "Which medicines are at risk of expiry?",
  "What should we procure urgently?",
  "Which facilities need immediate attention?",
  "What happens if demand increases by 20%?",
  "Which hospital has excess paracetamol stock?",
];

export function AssistantDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [messages, setMessages] = useState<MessageItem[]>([
    {
      id: 1,
      sender: "assistant",
      text: "Hello! I am the MediSupply AI Assistant. Ask me about live medicine stockouts, expiry risks, inter-facility transfers, procurement priorities, or what-if demand scenarios.",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [contextMedId, setContextMedId] = useState<number | null>(null);
  const [contextMedName, setContextMedName] = useState<string | null>(null);
  const [contextFacId, setContextFacId] = useState<number | null>(null);

  if (!open) return null;

  const sendQuestion = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || loading) return;

    const userMsg: MessageItem = {
      id: Date.now(),
      sender: "user",
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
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
        {
          id: Date.now() + 1,
          sender: "assistant",
          text: res.answer,
          response: res,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          sender: "assistant",
          text:
            err instanceof Error
              ? `Unable to retrieve live supply answer: ${err.message}`
              : "Assistant request failed.",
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
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="assistant-title"
    >
      <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-600 text-white">
              <Bot className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="assistant-title" className="text-sm font-bold text-slate-900">
                MediSupply AI Assistant
              </h2>
              <p className="text-[11px] text-slate-500">
                Grounded in live database inventory &amp; forecasting engines
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Assistant"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Active Follow-up Context Pill */}
        {contextMedName && (
          <div className="flex items-center justify-between border-b border-teal-100 bg-teal-50/70 px-5 py-1.5 text-[11px] text-teal-900">
            <span>
              Follow-up context active: <strong>{contextMedName}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setContextMedId(null);
                setContextMedName(null);
                setContextFacId(null);
              }}
              className="font-semibold text-teal-700 hover:underline"
            >
              Clear
            </button>
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${
                m.sender === "user" ? "items-end" : "items-start"
              }`}
            >
              <div
                className={`max-w-[92%] rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                  m.sender === "user"
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-800"
                }`}
              >
                <p>{m.text}</p>

                {m.response && (
                  <div className="mt-3 space-y-2.5 border-t border-slate-200 pt-2.5">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-teal-700">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      {m.response.engine_mode === "external_llm_grounded"
                        ? "External LLM + Grounded Data"
                        : "Deterministic Grounded Engine"}
                    </div>

                    {m.response.observed_data.length > 0 && (
                      <div className="rounded-lg bg-white p-2.5 text-[11px]">
                        <div className="flex items-center gap-1 font-semibold text-slate-700">
                          <Database className="h-3 w-3 text-slate-500" aria-hidden="true" />
                          Retrieved Database Facts
                        </div>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600">
                          {m.response.observed_data.map((d, i) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {m.response.calculated_predictions.length > 0 && (
                      <div className="rounded-lg bg-white p-2.5 text-[11px]">
                        <div className="flex items-center gap-1 font-semibold text-slate-700">
                          <Calculator className="h-3 w-3 text-teal-600" aria-hidden="true" />
                          Calculated Predictions
                        </div>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600">
                          {m.response.calculated_predictions.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {m.response.proposed_actions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {m.response.proposed_actions.map((act) => (
                          <button
                            key={act.label}
                            type="button"
                            onClick={() => {
                              navigate(act.route);
                              onClose();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-700"
                          >
                            {act.label}
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}

                    <p className="text-[10px] text-slate-400">
                      {m.response.disclaimer}
                    </p>
                  </div>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="text-xs italic text-slate-500">
              Analyzing live facility stock, consumption logs, and optimization rules...
            </div>
          )}
        </div>

        {/* Starter Question Chips */}
        <div className="border-t border-slate-100 bg-slate-50 px-5 py-2.5">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Suggested Questions
          </p>
          <div className="flex flex-wrap gap-1.5">
            {STARTER_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={loading}
                onClick={() => void sendQuestion(chip)}
                className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-teal-500 hover:text-teal-800"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        {/* Input */}
        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 border-t border-slate-200 px-5 py-3"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about stockouts, expiry, transfers, or 20% surge..."
            aria-label="Ask MediSupply AI Assistant"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            aria-label="Send question"
            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            Ask
          </button>
        </form>
      </div>
    </div>
  );
}
