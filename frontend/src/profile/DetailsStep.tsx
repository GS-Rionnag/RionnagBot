/** The game's own questions, when it has any. */
import type { Draft, Errors, Game } from './draft.ts';

export function DetailsStep({ game, draft, errors, onAnswer }: {
  game: Game;
  draft: Draft;
  errors: Errors;
  onAnswer: (key: string, value: string) => void;
}) {
  return <div className="card stack">
    {game.questions.map((question) => {
      const id = `pf-q-${question.key}`;
      const value = draft.answers[question.key] ?? '';
      const error = errors[`q_${question.key}`];
      const described = [question.help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
      const props = { id, value, 'aria-invalid': error ? true : undefined, 'aria-describedby': described };
      return <div key={question.key} className="field">
        <label htmlFor={id}>{question.label}{question.required ? ' (required)' : ''}</label>
        {question.type === 'choice'
          ? <select {...props} required={question.required} onChange={(event) => onAnswer(question.key, event.target.value)}>
            <option value="">Choose an option</option>
            {question.options.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          : <input {...props} required={question.required} maxLength={question.maxLength}
            onChange={(event) => onAnswer(question.key, event.target.value)} />}
        {question.help && <small className="muted" id={`${id}-help`}>{question.help}</small>}
        {error && <small className="pf-field-error" id={`${id}-error`}>{error}</small>}
      </div>;
    })}
  </div>;
}
