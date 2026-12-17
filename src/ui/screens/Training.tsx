import { useMemo, useState } from 'react';
import { useApp } from '../../store/app';
import { DIFFICULTIES, Difficulty, EXERCISE_LABELS, Exercise, ExerciseType, Grade, generateExercise, gradeExercise, nextSkill, updateSkill, TrainingAttempt } from '../../engine/training';
import { emptyRange } from '../../engine/range';
import { CLASS_COMBOS } from '../../engine/combos';
import { parseRange } from '../../engine/parser';
import { RangeMatrix } from '../RangeMatrix';
import { CardText, pct } from '../common';

const TYPES = Object.keys(EXERCISE_LABELS) as ExerciseType[];

export function Training() {
  const app = useApp();
  const [tab, setTab] = useState<'train' | 'progress'>('train');
  const [types, setTypes] = useState<ExerciseType[]>(TYPES);
  const [difficulty, setDifficulty] = useState<Difficulty>('beginner');
  const [adaptive, setAdaptive] = useState(true);
  const [ex, setEx] = useState<Exercise | null>(null);
  const [answer, setAnswer] = useState('');
  const [choice, setChoice] = useState<number | null>(null);
  const [painted, setPainted] = useState<Float64Array>(emptyRange());
  const [brush, setBrush] = useState(1);
  const [grade, setGrade] = useState<Grade | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const next = () => {
    setErr(null);
    try {
      let type = types[Math.floor(Math.random() * types.length)];
      let diff = difficulty;
      if (adaptive) {
        const cands = types.map((t) => `${t}:${difficulty}`);
        const s = nextSkill(app.skills, cands);
        type = s.split(':')[0] as ExerciseType;
        diff = s.split(':')[1] as Difficulty;
      }
      const presets = app.presets.filter((p) => p.category === 'RFI' || /open|rfi/i.test(p.name)).map((p) => ({ name: p.name, notation: p.notation, source: p.source === 'illustrative' ? `ILLUSTRATIVE preset “${p.name}” (not GTO)` : p.source === 'solver' ? `Solver import “${p.name}”` : `Your preset “${p.name}”` }));
      setEx(generateExercise(type, diff, Date.now(), presets));
      setAnswer(''); setChoice(null); setPainted(emptyRange()); setGrade(null);
    } catch (e) { setErr((e as Error).message); }
  };
  const submit = () => {
    if (!ex) return;
    let g: Grade;
    if (ex.answerKind === 'number') {
      const v = Number(answer.replace('%', ''));
      if (answer.trim() === '' || !Number.isFinite(v)) { setErr('Enter a number'); return; }
      g = gradeExercise(ex, v);
    } else if (ex.answerKind === 'choice') {
      if (choice === null) { setErr('Pick an answer'); return; }
      g = gradeExercise(ex, choice);
    } else g = gradeExercise(ex, painted);
    setErr(null);
    setGrade(g);
    const prev = app.skills.find((s) => s.skill === ex.skill);
    const att: TrainingAttempt = { id: ex.id, type: ex.type, difficulty: ex.difficulty, skill: ex.skill, prompt: ex.prompt, score: g.score, correct: g.correct, at: Date.now(), feedback: g.feedback };
    app.recordAttempt(att, updateSkill(prev, ex.skill, g));
  };
  const paint = (cls: number) => {
    const w = new Float64Array(painted);
    for (const c of CLASS_COMBOS[cls]) w[c] = brush;
    setPainted(w);
  };
  const reference = useMemo(() => (grade && ex?.answerKind === 'range' && ex.referenceNotation ? parseRange(ex.referenceNotation) : null), [grade, ex]);
  const context = useMemo(() => (ex?.contextNotation ? parseRange(ex.contextNotation) : null), [ex]);

  return (
    <div className="col" style={{ maxWidth: 1100 }}>
      <div className="row"><h2>Training</h2><span className="spacer" />
        <button aria-pressed={tab === 'train'} onClick={() => setTab('train')}>Train</button>
        <button aria-pressed={tab === 'progress'} onClick={() => setTab('progress')}>Progress</button>
      </div>
      {tab === 'train' ? (
        <>
          <div className="panel col">
            <div className="row">
              <label>Difficulty</label>
              <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty)}>{DIFFICULTIES.map((d) => <option key={d} value={d}>{d === 'god' ? 'God Mode' : d[0].toUpperCase() + d.slice(1)}</option>)}</select>
              <label className="row"><input type="checkbox" checked={adaptive} onChange={(e) => setAdaptive(e.target.checked)} /> Adaptive (spaced repetition: overdue & weak skills first)</label>
            </div>
            <div className="row wrap">
              {TYPES.map((t) => (
                <label key={t} className="row small"><input type="checkbox" checked={types.includes(t)} onChange={(e) => setTypes(e.target.checked ? [...types, t] : types.filter((x) => x !== t).length ? types.filter((x) => x !== t) : types)} />{EXERCISE_LABELS[t]}</label>
              ))}
            </div>
            <div className="row"><button className="primary" onClick={next}>{ex ? 'Next exercise' : 'Start'}</button></div>
          </div>
          {err && <div className="notice error">{err}</div>}
          {ex && (
            <div className="panel col" data-testid="exercise">
              <div className="small muted">{EXERCISE_LABELS[ex.type]} · {ex.difficulty}</div>
              <div style={{ fontSize: '1.1em' }}>{ex.prompt}</div>
              <div className="row">
                {ex.board.length > 0 && <span>Board: <CardText cards={ex.board} /></span>}
                {ex.hero.length > 0 && <span>Hero: <CardText cards={ex.hero} /></span>}
              </div>
              {context && <div className="col"><span className="small muted">Range in question: <span className="mono">{ex.contextNotation}</span></span></div>}
              {ex.answerKind === 'number' && (
                <div className="row"><input autoFocus inputMode="decimal" value={answer} onChange={(e) => setAnswer(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !grade && submit()} placeholder="Your answer" disabled={!!grade} /></div>
              )}
              {ex.answerKind === 'choice' && (
                <div className="row wrap">{ex.choices!.map((c, i) => (
                  <button key={c} aria-pressed={choice === i} disabled={!!grade} className={grade ? (i === ex.expectedChoice ? 'good' : i === choice ? 'bad' : '') : ''} onClick={() => setChoice(i)}>{c}</button>
                ))}</div>
              )}
              {ex.answerKind === 'range' && (
                <div className="grid2" style={{ alignItems: 'start' }}>
                  <div className="col">
                    <div className="row small"><span>Brush</span><input type="range" min={0} max={1} step={0.25} value={brush} onChange={(e) => setBrush(Number(e.target.value))} /><span>{pct(brush, 0)}</span><button className="small" onClick={() => setPainted(emptyRange())}>Clear</button></div>
                    <RangeMatrix weights={painted} mask={null} mode="weight" selected={[]} onSelect={() => {}} onPaint={grade ? undefined : paint} label="Your range" />
                  </div>
                  {reference && <div className="col"><span className="small">Reference — {ex.referenceSource}</span><RangeMatrix weights={reference} mask={null} mode="weight" selected={[]} onSelect={() => {}} label="Reference" /></div>}
                </div>
              )}
              {!grade && <div className="row"><button className="primary" onClick={submit}>Submit</button><button onClick={next}>Skip</button></div>}
              {grade && (
                <div className={`notice ${grade.correct ? 'ok' : 'error'}`}>
                  <b>{grade.correct ? 'Correct' : 'Not quite'} — score {pct(grade.score, 0)}</b>
                  <ul>{grade.feedback.map((f, i) => <li key={i}>{f}</li>)}</ul>
                </div>
              )}
            </div>
          )}
        </>
      ) : <Progress />}
    </div>
  );
}

function Progress() {
  const app = useApp();
  const byType = TYPES.map((t) => {
    const a = app.attempts.filter((x) => x.type === t);
    return { t, n: a.length, acc: a.length ? a.filter((x) => x.correct).length / a.length : NaN, avg: a.length ? a.reduce((s, x) => s + x.score, 0) / a.length : NaN };
  });
  const now = Date.now();
  return (
    <div className="col">
      <div className="panel">
        <h3>By exercise type ({app.attempts.length} attempts)</h3>
        <table className="t"><thead><tr><th>Type</th><th className="num">Attempts</th><th className="num">Correct</th><th className="num">Avg score</th></tr></thead>
          <tbody>{byType.map((r) => <tr key={r.t}><td>{EXERCISE_LABELS[r.t]}</td><td className="num">{r.n}</td><td className="num">{pct(r.acc, 0)}</td><td className="num">{pct(r.avg, 0)}</td></tr>)}</tbody></table>
      </div>
      <div className="panel">
        <h3>Skills (Leitner boxes 1–5)</h3>
        <table className="t"><thead><tr><th>Skill</th><th className="num">Box</th><th className="num">Accuracy</th><th>Next review</th></tr></thead>
          <tbody>{[...app.skills].sort((a, b) => a.box - b.box).map((s) => (
            <tr key={s.skill}><td>{s.skill}</td><td className="num">{s.box}</td><td className="num">{pct(s.correct / s.attempts, 0)} ({s.attempts})</td><td>{s.due <= now ? 'due now' : new Date(s.due).toLocaleString()}</td></tr>
          ))}</tbody></table>
      </div>
      <div className="panel">
        <h3>Recent attempts</h3>
        <table className="t"><tbody>{app.attempts.slice(-20).reverse().map((a) => (
          <tr key={a.id + a.at}><td className="small">{new Date(a.at).toLocaleString()}</td><td>{a.correct ? '✓' : '✗'}</td><td className="small">{a.prompt}</td><td className="num">{pct(a.score, 0)}</td></tr>
        ))}</tbody></table>
      </div>
    </div>
  );
}
