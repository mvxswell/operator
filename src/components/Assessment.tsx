"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { QuizSave } from "@/lib/quizProgress";
import { PostScore } from "@/components/PostScore";
import { QuestionCard } from "@/components/QuestionCard";
import { ShareResultCard } from "@/components/ShareResultCard";
import { SharedChallenge } from "@/components/SharedChallenge";
import { Calculator } from "@/components/Calculator";
import { PracticeLinks } from "@/components/PracticeLinks";
import { CountUp } from "@/components/CountUp";
import { Button, ButtonLink, DataTable, DifficultyPips, Eyebrow, Panel, SkillBar } from "@/components/ui";
import { findQuestion } from "@/data";
import { questionNeedsCalculator } from "@/lib/calculatorNeed";
import { CATEGORY_MAP } from "@/lib/categories";
import { nextSkillToTrain } from "@/lib/nextSkill";
import { operatorTier, type OperatorResult } from "@/lib/scoring";
import { operatorShareText, skillShareText } from "@/lib/shareResult";
import { setQuizGuard } from "@/lib/quizGuard";
import { track } from "@/lib/track";
import type { CategoryId, Question } from "@/lib/types";
import { useProfile } from "@/lib/useProfile";
import { useQuizEngine, type QuizEngine } from "@/lib/useQuizEngine";

export interface AssessmentProps {
  variant: "operator" | "skill";
  /** Heading on the intro and results screens. */
  title: string;
  introBody: string;
  scoreLabel: string;
  pool: readonly Question[];
  length: number;
  restrictTo?: readonly CategoryId[];
  personalBest: number;
  onComplete: (result: OperatorResult) => void;
  /** Leaderboard mode. Operator Test uses "operator"; skill tests pass the skill slug. */
  boardMode?: string;
  /** Extra links rendered under the results actions. */
  backHref?: string;
  backLabel?: string;
  /** Skill tests pass the skill id so results and events name that skill. */
  category?: CategoryId;
}

export function Assessment(props: AssessmentProps) {
  const { pool, length, restrictTo, variant, category } = props;
  const engine = useQuizEngine({ pool, length, restrictTo, persist: { variant, category } });
  const { start } = engine;
  const autoStarted = useRef(false);

  useLayoutEffect(() => {
    if (autoStarted.current) return;
    if (new URLSearchParams(window.location.search).get("start") !== "1") return;
    autoStarted.current = true;
    const name = flowEvent(variant, category, "start");
    if (name) track(name);
    start();
  }, [start, variant, category]);

  useOperatorProgress(variant, engine);

  const quizRunning = engine.phase === "question" || engine.phase === "feedback";
  const quizQuestion = engine.current ? engine.current.index + 1 : 0;
  const quizTotal = engine.total;

  useEffect(() => {
    if (!quizRunning || quizQuestion === 0) {
      setQuizGuard(null);
      return;
    }
    setQuizGuard({ question: quizQuestion, total: quizTotal });
    return () => setQuizGuard(null);
  }, [quizRunning, quizQuestion, quizTotal]);

  switch (engine.phase) {
    case "intro":
      return (
        <Intro
          {...props}
          total={engine.total}
          pending={engine.pending}
          onStart={engine.start}
          onResume={engine.resume}
        />
      );
    case "complete":
      return <Results {...props} engine={engine} />;
    default:
      return <Run {...props} engine={engine} />;
  }
}

type Engine = QuizEngine;

/* ---------------------------------- Intro --------------------------------- */

function flowEvent(
  variant: AssessmentProps["variant"],
  category: CategoryId | undefined,
  action: "intro" | "start" | "complete",
): string | null {
  if (variant === "operator") return `operator:${action}`;
  if (!category) return null;
  return `skill:${category}:${action}`;
}

function useOperatorProgress(variant: AssessmentProps["variant"], engine: Engine) {
  const sentAbandon = useRef<number | null>(null);
  const sentCheckpoint = useRef(0);
  const active = variant === "operator" && (engine.phase === "question" || engine.phase === "feedback");
  const questionNumber = (engine.current?.index ?? 0) + 1;
  const activeRef = useRef(active);
  const questionRef = useRef(questionNumber);

  useEffect(() => {
    activeRef.current = active;
    questionRef.current = questionNumber;
  }, [active, questionNumber]);

  useEffect(() => {
    if (variant !== "operator") return;
    const n = engine.answeredCount;
    if (n !== 1 && n !== 5 && n !== 10 && n !== 15 && n !== 20) return;
    if (sentCheckpoint.current === n) return;
    sentCheckpoint.current = n;
    track(`operator:q:${n}`);
  }, [variant, engine.answeredCount]);

  useEffect(() => {
    if (!active) return;
    const send = () => {
      const n = questionRef.current;
      if (sentAbandon.current === n) return;
      sentAbandon.current = n;
      track(`operator:abandon:${n}`);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") send();
    };
    window.addEventListener("pagehide", send);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", send);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [active, questionNumber]);

  useEffect(() => {
    if (variant !== "operator") return;
    return () => {
      if (!activeRef.current) return;
      const n = questionRef.current;
      if (sentAbandon.current === n) return;
      sentAbandon.current = n;
      track(`operator:abandon:${n}`);
    };
  }, [variant]);
}

function Intro({
  variant,
  category,
  title,
  introBody,
  personalBest,
  scoreLabel,
  total,
  pending,
  onStart,
  onResume,
  backHref,
  backLabel,
}: AssessmentProps & {
  total: number;
  pending: QuizSave | null;
  onStart: () => void;
  onResume: () => void;
}) {
  useEffect(() => {
    const name = flowEvent(variant, category, "intro");
    if (name) track(name);
  }, [variant, category]);

  // Resume uses the existing start event. A separate name would need a new
  // allow-list entry and a matching privacy-page line.
  const begin = (run: () => void) => {
    const name = flowEvent(variant, category, "start");
    if (name) track(name);
    run();
  };

  const eyebrow =
    variant === "operator"
      ? `${total} questions · about 10 minutes · progress saved on this device`
      : `${total} questions · adaptive difficulty`;

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 max-sm:pb-48 sm:px-6 sm:py-14">
      <SharedChallenge quiz={variant === "skill" ? category ?? "" : "operator"} />
      <div className="brand-hero stack-rise">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h1 className="mt-4 text-3xl font-semibold tracking-[-0.02em] text-ink sm:text-4xl">
          {title}
        </h1>
        <p className="mt-4 text-[16px] leading-relaxed text-muted">{introBody}</p>

        {personalBest > 0 ? (
          <p className="mt-6 text-sm text-muted">
            Your best {scoreLabel.toLowerCase()}:{" "}
            <span className="tabular font-semibold text-accent">{personalBest}</span>
          </p>
        ) : null}

        <div className={`mt-8 flex flex-wrap gap-3 ${pending ? "flex-col sm:flex-row" : "flex-row"} max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-40 max-sm:mt-0 max-sm:border-t max-sm:border-line max-sm:bg-bg/92 max-sm:px-4 max-sm:pt-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:backdrop-blur-md`}>
          {pending ? (
            <>
              <Button size="lg" onClick={() => begin(onResume)}>
                Resume · question {pending.index + 1} of {total}
              </Button>
              <Button size="lg" variant="secondary" onClick={() => begin(onStart)}>
                Start over
              </Button>
            </>
          ) : (
            <Button size="lg" className="max-sm:flex-1" onClick={() => begin(onStart)}>
              {personalBest > 0 ? `Beat ${personalBest}` : "Start"}
            </Button>
          )}
          {backHref ? (
            <ButtonLink href={backHref} variant={pending ? "ghost" : "secondary"} size="lg" className="max-sm:shrink-0">
              {backLabel ?? "Back"}
            </ButtonLink>
          ) : null}
          {pending ? (
            <p className="text-[13px] text-faint sm:basis-full">Saved on this device for 24 hours.</p>
          ) : null}
        </div>

        <Panel className="mt-8 divide-y divide-line-soft">
          <Rule text="Questions get harder as you get them right, and easier if you slip." />
          <Rule text="Everything you need to answer is in the scenario. No trivia, no outside knowledge." />
        </Panel>

        <HowItWorks />
      </div>
    </div>
  );
}

function Rule({ text, className = "" }: { text: string; className?: string }) {
  return (
    <p className={`flex gap-3 px-5 py-3.5 text-sm leading-relaxed text-muted ${className}`}>
      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-accent" />
      {text}
    </p>
  );
}

function HowItWorks() {
  return (
    <details className="group mt-4 rounded-xl border border-line bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
        How it works
        <span className="text-muted group-open:hidden" aria-hidden="true">+</span>
        <span className="hidden text-muted group-open:inline" aria-hidden="true">−</span>
      </summary>
      <div className="divide-y divide-line-soft border-t border-line-soft">
        <Rule text="Accuracy counts most, difficulty next, speed last — guessing quickly will not help." />
        <Rule
          className="[@media(pointer:coarse)]:hidden"
          text="Press 1–4 or A–D to answer, then Enter for the next question."
        />
        <Rule text="A scratch calculator opens on questions with figures to work." />
      </div>
    </details>
  );
}

/* ----------------------------------- Run ---------------------------------- */

function Run({ engine }: AssessmentProps & { engine: Engine }) {
  const { current, phase, selectedChoiceId, answeredCount, total, next, answer, streak } = engine;

  // Enter or Space advances once an answer has been revealed.
  useEffect(() => {
    if (phase !== "feedback") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || document.querySelector('[data-calculator-open="true"]') || (e.target instanceof HTMLElement && e.target.closest('button, a, input, textarea, select, [contenteditable="true"]'))) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, next]);

  // Each new question starts at the top, in the window and in the mobile
  // scenario area that scrolls on its own while the calculator dock is shown.
  const questionId = current?.question.id;
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    const main = document.getElementById("main-content");
    if (main) main.scrollTop = 0;
  }, [questionId]);

  if (!current) return null;

  const revealed = phase === "feedback";
  const correct = revealed && selectedChoiceId === current.question.correctChoiceId;
  const progress = (answeredCount / total) * 100;
  const showCalculator = questionNeedsCalculator(current.question);
  const bottomPad = showCalculator ? "pb-28 sm:pb-32" : revealed ? "pb-24" : "pb-10";

  return (
    <div className={`mx-auto max-w-2xl px-4 pt-8 sm:px-6 sm:pt-12 ${bottomPad}`}>
      {/* Progress header */}
      <div className="panel-depth mb-8 rounded-xl border border-line bg-surface p-4">
        <div className="mb-2 flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-muted">
          <span>
            Question {current.index + 1} of {total}
            <span className="text-faint"> · saved</span>
          </span>
          <span className="flex items-center gap-3">
            {streak >= 3 ? (
              <span className="font-medium text-accent">{streak} streak</span>
            ) : null}
            <span className="hidden sm:inline">Level</span>
            <DifficultyPips level={current.question.difficulty} />
          </span>
        </div>
        <div className="h-0.5 overflow-hidden rounded-full bg-line-soft">
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-500 ease-out"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      <QuestionCard
        question={current.question}
        choices={current.choices}
        selectedChoiceId={selectedChoiceId}
        onSelect={answer}
        revealed={revealed}
      />

      {/* Keyed by question so an open calculator sheet collapses on Next. */}
      {showCalculator ? <Calculator key={questionId} /> : null}

      {revealed ? (
        <div data-quiz-feedback className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/92 backdrop-blur-md">
          <div className="mx-auto flex max-w-2xl items-center gap-4 px-4 py-3.5 sm:px-6">
            <span
              className={`text-sm font-semibold ${correct ? "text-pos" : "text-neg"}`}
            >
              {correct ? "Correct" : "Not the best call"}
            </span>
            <Button className="ml-auto" onClick={next}>
              {answeredCount >= total ? "See results" : "Next"}
              <span className="hidden text-[11px] opacity-75 sm:inline">Enter</span>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* --------------------------------- Results -------------------------------- */

function Results({
  variant,
  category,
  title,
  scoreLabel,
  personalBest,
  onComplete,
  backHref,
  backLabel,
  boardMode = "operator",
  engine,
}: AssessmentProps & { engine: Engine }) {
  const { result, attempts, reset, start } = engine;
  const savedRef = useRef(false);
  const [previousBest] = useState(personalBest);

  useEffect(() => {
    if (result && !savedRef.current) {
      savedRef.current = true;
      onComplete(result);
    }
  }, [result, onComplete]);

  useEffect(() => {
    const name = flowEvent(variant, category, "complete");
    if (name) track(name);
  }, [variant, category]);

  const replay = useCallback(() => {
    track("result:retake");
    savedRef.current = false;
    reset();
    start();
  }, [reset, start]);

  const { profile, hydrated } = useProfile();

  if (!result) return null;

  const tier = operatorTier(result.score);
  const isRecord = result.score > previousBest;
  const missed = attempts.filter((a) => !a.correct);
  const weak = new Map<string, { question: Question; count: number }>();
  for (const attempt of missed) {
    const question = findQuestion(attempt.questionId);
    if (!question) continue;
    const key = `${question.category}:${question.subskill}`;
    const previous = weak.get(key);
    weak.set(key, { question, count: (previous?.count ?? 0) + 1 });
  }
  const weakSubskills = [...weak.values()].sort((a, b) => b.count - a.count).slice(0, 3);
  const trainId =
    variant === "operator"
      ? (result.weakest?.category ?? null)
      : category && hydrated
        ? nextSkillToTrain(category, profile.skills)
        : null;
  const shared =
    variant === "skill" && category
      ? skillShareText(result.score, tier.label, title, category)
      : operatorShareText(result.score, tier.label);

  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
      {/* Score */}
      <div className="brand-hero text-center">
        <Eyebrow>{scoreLabel}</Eyebrow>
        <p className="tabular mt-3 text-[80px] font-semibold leading-none tracking-[-0.04em] text-accent sm:text-[104px]">
          <CountUp value={result.score} durationMs={1300} />
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <span className="rounded-md border border-accent/30 bg-accent-soft px-2.5 py-1 text-[12px] font-medium text-accent">
            {tier.label}
          </span>
          {isRecord ? (
            <span className="rounded-md border border-pos/40 bg-pos-soft px-2.5 py-1 text-[12px] font-medium text-pos">
              New personal best
            </span>
          ) : previousBest > 0 ? (
            <span className="rounded-md border border-line bg-surface-2 px-2.5 py-1 text-[12px] text-muted">
              Best {previousBest}
            </span>
          ) : null}
        </div>
        <p className="mt-3 text-sm text-muted">{tier.note}</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
          {trainId ? (
            <ButtonLink
              href={`/skills/${trainId}/`}
              size="lg"
              className="w-full sm:w-auto"
              onClick={() => track("result:train")}
            >
              Train {CATEGORY_MAP[trainId].name}
            </ButtonLink>
          ) : null}
          <Button size="lg" variant="ghost" className="w-full sm:w-auto" onClick={replay}>
            Retake
          </Button>
        </div>
      </div>

      <ShareResultCard title={title} score={String(result.score)} verdict={tier.label} shared={shared} />

      {/* Headline stats */}
      <Panel className="mt-10 grid grid-cols-3 divide-x divide-line-soft">
        <ResultStat label="Highest Level" value={result.highestLevel} />
        <ResultStat label="Accuracy" value={`${Math.round(result.accuracy * 100)}%`} />
        <ResultStat label="Avg Decision" value={`${result.avgSeconds.toFixed(1)}s`} />
      </Panel>

      <ScoreBreakdown result={result} />
      <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="Recommended practice">
        <h2 className="font-semibold text-ink">Turn the result into your next good call</h2>
        {weakSubskills.length ? weakSubskills.map(({ question }) => <PracticeLinks key={question.id} category={question.category} questionId={question.id} subskill={question.subskill} />) : <PracticeLinks category={result.weakest?.category ?? category ?? "financial"} />}
      </section>

      {variant === "operator" ? <SkillSection result={result} /> : null}

      {missed.length ? <ReviewSection missedIds={missed.map((m) => m.questionId)} /> : null}

      <PostScore mode={boardMode} score={result.score} durationMs={engine.durationMs} />

      <div className="mt-10 flex flex-col gap-3 sm:flex-row">
        <ButtonLink
          href="/progress/"
          variant="secondary"
          size="lg"
          onClick={() => track("result:progress")}
        >
          View my progress
        </ButtonLink>
        <ButtonLink href="/badges/" variant="ghost" size="lg">
          Badges
        </ButtonLink>
        {backHref ? (
          <ButtonLink href={backHref} variant="ghost" size="lg">
            {backLabel ?? "Back"}
          </ButtonLink>
        ) : null}
      </div>
    </div>
  );
}

function ResultStat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="px-4 py-5 text-center">
      <p className="text-[11px] uppercase tracking-[0.13em] text-muted">{label}</p>
      <p className="tabular mt-1.5 text-2xl font-semibold text-ink">{value}</p>
    </div>
  );
}

function ScoreBreakdown({ result }: { result: OperatorResult }) {
  const parts = [
    { label: "Accuracy", value: result.breakdown.accuracy, max: 500 },
    { label: "Difficulty handled", value: result.breakdown.difficulty, max: 350 },
    { label: "Speed", value: result.breakdown.speed, max: 150 },
  ];

  return (
    <div className="mt-3 flex flex-col gap-1.5 rounded-xl border border-line bg-surface px-5 py-4">
      <p className="mb-1 text-[11px] uppercase tracking-[0.13em] text-muted">Where the score came from</p>
      {parts.map((part) => (
        <div key={part.label} className="flex items-center gap-3">
          <p className="w-[128px] shrink-0 text-[12px] text-muted sm:w-[150px]">{part.label}</p>
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-line-soft">
            <div
              className="h-full rounded-full bg-accent/70 transition-[width] duration-1000 ease-out"
              style={{ width: `${(part.value / part.max) * 100}%` }}
            />
          </div>
          <p className="tabular w-16 shrink-0 text-right text-[12px] text-muted">
            {part.value}
            <span className="text-faint">/{part.max}</span>
          </p>
        </div>
      ))}
    </div>
  );
}

function SkillSection({ result }: { result: OperatorResult }) {
  const { strongest, weakest } = result;

  return (
    <section className="mt-10">
      <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-faint">
        Skill breakdown
      </h2>

      <Panel className="mt-3 divide-y divide-line-soft px-5">
        {result.skills.map((skill) => (
          <SkillBar
            key={skill.category}
            category={skill.category}
            score={skill.score}
            detail={
              skill.asked
                ? `${skill.correct}/${skill.asked} correct · avg level ${skill.avgDifficulty.toFixed(1)}`
                : "Not sampled in this run"
            }
          />
        ))}
      </Panel>

      {strongest && weakest && strongest.category !== weakest.category ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-line bg-surface p-5">
            <p className="text-[11px] uppercase tracking-[0.13em] text-muted">Strongest skill</p>
            <p className="mt-1.5 text-lg font-semibold text-ink">
              {CATEGORY_MAP[strongest.category].name}
            </p>
            <p className="mt-1 text-sm text-muted">
              {CATEGORY_MAP[strongest.category].blurb} — scored {strongest.score}.
            </p>
          </div>
          <div className="rounded-xl border border-accent/25 bg-accent-soft/40 p-5">
            <p className="text-[11px] uppercase tracking-[0.13em] text-accent">
              Biggest opportunity
            </p>
            <p className="mt-1.5 text-lg font-semibold text-ink">
              {CATEGORY_MAP[weakest.category].name}
            </p>
            <p className="mt-1 text-sm text-muted">
              {CATEGORY_MAP[weakest.category].name} is currently your biggest opportunity for
              improvement.
            </p>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function ReviewSection({ missedIds }: { missedIds: string[] }) {
  const [open, setOpen] = useState(false);
  const questions = missedIds.map(findQuestion).filter(Boolean) as Question[];
  if (!questions.length) return null;

  return (
    <section className="mt-10">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between rounded-xl border border-line bg-surface px-5 py-4 text-left transition-colors hover:border-faint"
      >
        <span className="text-sm font-medium text-ink">
          Review the {questions.length} you missed
        </span>
        <span className="text-muted">{open ? "−" : "+"}</span>
      </button>

      {open ? (
        <div className="mt-2 flex flex-col gap-2">
          {questions.map((q) => (
            <div key={q.id} className="rounded-xl border border-line bg-surface p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-accent">
                  {CATEGORY_MAP[q.category].name}
                </span>
                <Link
                  href={`/skills/${q.category}/`}
                  className="text-[11px] text-faint underline-offset-2 hover:text-muted hover:underline"
                >
                  Train this
                </Link>
                <span className="ml-auto text-[11px] text-faint">Level {q.difficulty}</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-muted">{q.scenario}</p>
              {q.data ? <DataTable data={q.data} /> : null}
              <p className="mt-3 text-sm text-ink">
                <span className="text-pos">Best answer: </span>
                {q.choices.find((c) => c.id === q.correctChoiceId)?.text}
              </p>
              {q.work?.length ? (
                <ol className="mt-3 space-y-1.5 border-l border-accent/30 pl-4 text-sm leading-relaxed text-muted">
                  {q.work.map((step) => <li key={step}>{step}</li>)}
                </ol>
              ) : null}
              <p className="mt-2 text-sm leading-relaxed text-muted">{q.explanation}</p>
              <PracticeLinks category={q.category} subskill={q.subskill} questionId={q.id} />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
