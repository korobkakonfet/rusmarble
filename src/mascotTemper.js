/** @file What the RusMarble girl says when she is clicked again and again: one stage per click.
 *
 * Always in Russian, whatever the interface language: it is her voice, not interface text. The lines
 * avoid words that would give the user a gender. `heat` (1-5) sets how hard she shakes and how hot her
 * backdrop and text get. `glass` is what happens to the pane in front of her: at 1 she punches it and it
 * cracks, 2 and 3 are more cracks, at 4 she smashes it. It stays that way for the stages after.
 */

/** Clicks she puts up with. The next one starts the first stage. */
export const PATIENT_CLICKS = 2;
/** Without another click for this long she calms down. */
export const CALM_DOWN_MS = 5000;
/** How long the last stage lasts. She ignores clicks until it is over. */
export const SULK_MS = 9000;

export const TEMPER_STAGES = [
  { face: 'annoyed', heat: 1, line: 'Эй! Не тыкай в меня.' },
  { face: 'annoyed', heat: 1, line: 'Я серьёзно. Хватит.' },
  { face: 'angry', heat: 2, line: 'СТОП!' },
  { face: 'angry', heat: 2, line: 'СТОП, я сказала! Руки убери!' },
  { face: 'shouting', heat: 2, line: 'Тебе что, заняться нечем?!' },
  { face: 'gritting', heat: 3, line: 'Блин, да отстань ты уже!' },
  { face: 'shouting', heat: 3, line: 'Чёрт возьми, ПРЕКРАТИ!' },
  { face: 'gritting', heat: 3, line: 'Задолбали! Иди пиксели ставь!' },
  { face: 'shouting', heat: 3, line: 'Какого хрена ты всё ещё тыкаешь?!' },
  { face: 'furious', heat: 4, line: 'Вали на хрен отсюда!' },
  { face: 'roaring', heat: 4, line: 'Да вы там совсем ОХРЕНЕЛИ?!' },
  { face: 'furious', heat: 4, line: 'С*КА, ХВАТИТ!!!' },
  { face: 'roaring', heat: 5, line: 'БЛ*ТЬ, ДА СКОЛЬКО МОЖНО?!' },
  { face: 'roaring', heat: 5, line: 'ИДИ НА Х*Й!!! ПАЛЕЦ ОТКУШУ!!!' },
  { face: 'roaring', heat: 5, line: 'НУ ВСЁ, ДОСТАЛИ!!! БАМ!!!', glass: 1 },
  { face: 'furious', heat: 4, line: 'Слышишь, как стекло трещит?!', glass: 2 },
  { face: 'furious', heat: 5, line: 'Ещё один клик — и я ВЫЛЕЗУ ОТСЮДА!!!', glass: 3 },
  { face: 'roaring', heat: 5, line: 'БА-БАХ!!!', glass: 4 },
  { face: 'sulking', heat: 1, line: 'Всё. Я с тобой больше не разговариваю.' },
];

/** After smashing the glass she moves on to the next stage by herself. */
export const AFTER_SMASH_MS = 2500;

/** Said once she has calmed down, if it went as far as shouting. */
export const MAKING_UP = { face: 'neutral', heat: 0, line: 'Фух… Ладно, проехали. Но я всё помню.' };
export const MAKING_UP_FROM_STAGE = 5;
export const MAKING_UP_MS = 3500;
