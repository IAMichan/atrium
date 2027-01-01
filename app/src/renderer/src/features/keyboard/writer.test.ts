import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from './data/en.json'
import nl from './data/nl.json'
import { dateOf } from './dates'
import { OwnField } from './field'
import { inKeys, KEYS, keyAt, ROWS } from './layout'
import type { KeyboardOptions } from './options'
import { Phrases } from './phrases'
import { repliesTo } from './replies'
import { answerOf } from './sums'
import { Touches } from './touches'
import { Words, type WordList } from './words'
import { Writer } from './writer'

const words = new Words()
words.load(nl as unknown as WordList)
words.load(en as unknown as WordList)

const standard: KeyboardOptions = {
  languages: 'both',
  correct: true,
  suggest: true,
  capitals: true,
  fullStop: true,
  swipe: true,
  preview: true,
  sound: false,
  hand: null,
  phoneSpeech: false,
  replacements: [['mvg', 'Met vriendelijke groet,']],
}
const size = { width: 400, height: 216 }

let options: KeyboardOptions
let field: OwnField
let writer: Writer
let touches: Touches
let replies: string[] = []
const phrases = new Phrases()
const onReturn = vi.fn()

const middle = (id: string): [number, number] => {
  const key = KEYS[writer.layer].find((k) => k.id === id)
  if (!key) throw new Error(`No key ${id}`)
  return [((key.left + key.width / 2) / 100) * size.width, ((key.row + 0.5) / ROWS) * size.height]
}
const tap = (id: string): void => {
  touches.down(1, ...middle(id), size)
  touches.up(1)
}
const type = (text: string): void => {
  for (const c of text) tap(c === ' ' ? 'space' : c)
}
const first = (): string | undefined => writer.suggestions()[0]?.text

let ticksOnLift = false

beforeEach(() => {
  vi.useFakeTimers()
  ticksOnLift = false
  onReturn.mockClear()
  options = { ...standard }
  words.useLearned({ words: {}, pairs: {} })
  // A field of the page tells of a change before it is done with it.
  field = new OwnField(true, false, () => writer.look())
  writer = new Writer(field, {
    words,
    options: () => options,
    emojiFor: (w) => (w === 'hart' ? '❤️' : undefined),
    replies: () => replies,
    phraseFor: (before, typed) => phrases.after(before, typed),
    locale: 'nl-NL',
    changed: () => undefined,
    learned: () => undefined,
  })
  touches = new Touches({
    writer,
    options: () => options,
    onReturn,
    ticksOnLift: () => ticksOnLift,
    onPress: () => undefined,
    changed: () => undefined,
    onSwipe: () => undefined,
  })
})

describe('typing on the own keyboard', () => {
  it('starts a sentence with a capital, and puts a word right at the space', () => {
    type('hoi vandag ')
    expect(field.text).toBe('Hoi vandaag ')
  })

  it('gives back what you typed, and then leaves it', () => {
    type('hoi vandag ')
    const undo = writer.suggestions()[0]!
    expect(undo).toMatchObject({ kind: 'undo', text: 'vandag' })
    writer.choose(undo)
    expect(field.text).toBe('Hoi vandag ')
    type('vandag ')
    expect(field.text).toBe('Hoi vandag vandag ')
  })

  it('puts the word before right once the next one tells what it was', () => {
    type('ik hel ')
    expect(field.text).toBe('Ik hel ')
    type('je ')
    expect(field.text).toBe('Ik heb je ')
    expect(field.start).toBe(field.text.length)
    type('gezien ')
    expect(field.text).toBe('Ik heb je gezien ')
  })

  it('gives back the word before as well, and leaves it after erasing', () => {
    type('ik hel je ')
    const undo = writer.suggestions()[0]!
    expect(undo).toMatchObject({ kind: 'undo', text: 'hel je' })
    writer.choose(undo)
    expect(field.text).toBe('Ik hel je ')
    for (let i = 0; i < 10; i++) tap('delete')
    words.useLearned({ words: {}, pairs: {} })
    type('ik hel je ')
    for (let i = 0; i < 7; i++) tap('delete')
    type('hel je ')
    expect(field.text).toBe('Ik hel je ')
  })

  it('leaves a real word, and a word with more than a space after it', () => {
    type('wil je koffie of thee bij het ontbijt ')
    expect(field.text).toBe('Wil je koffie of thee bij het ontbijt ')
    tap('return')
    options.correct = false
    type('ik hel je ')
    expect(field.text).toContain('hel je')
  })

  it('leaves names, addresses and links alone', () => {
    type('zie ')
    tap('layer')
    tap('@')
    tap('layer')
    type('vandag ')
    expect(field.text).toBe('Zie @vandag ')
  })

  it('makes a full stop of two spaces', () => {
    type('ja  nee')
    expect(field.text).toBe('Ja. Nee')
  })

  it('replaces a short word by your text', () => {
    type('mvg ')
    expect(field.text).toBe('Met vriendelijke groet, ')
  })

  it('takes the space of a suggestion back before a full stop', () => {
    type('morge')
    writer.choose({ text: 'Morgen', kind: 'word' })
    expect(field.text).toBe('Morgen ')
    tap('layer')
    tap('.')
    expect(field.text).toBe('Morgen.')
  })

  it('does not add a second space after a suggestion', () => {
    writer.choose({ text: 'Morgen', kind: 'word' })
    type(' ')
    expect(field.text).toBe('Morgen ')
  })

  it('does not correct in a search', () => {
    writer.use(new OwnField(false, true))
    type('vandag ')
    writer.use(field)
    expect(field.text).toBe('')
  })

  it('sees that the message was sent', () => {
    type('hoi')
    field.text = ''
    field.select(0)
    writer.look()
    expect(writer.shift).toBe(1)
    type('ja')
    expect(field.text).toBe('Ja')
  })

  it('works out a sum', () => {
    field.replace('12×4=', 0, 0)
    writer.look()
    expect(first()).toBe('48')
    writer.choose(writer.suggestions()[0]!)
    expect(field.text).toBe('12×4= 48 ')
  })

  it('suggests an emoji for its name', () => {
    type('hart')
    expect(writer.suggestions().at(-1)).toMatchObject({ text: '❤️', kind: 'emoji' })
  })

  it('erases a whole emoji, and whole words after a while', () => {
    field.replace('Hoi 👍🏽', 0, 0)
    writer.look()
    writer.erase()
    expect(field.text).toBe('Hoi ')
    writer.erase(true)
    expect(field.text).toBe('')
  })

  it('moves the cursor over whole characters', () => {
    field.replace('a👍🏽b', 0, 0)
    writer.moveCursor(-2)
    expect(field.start).toBe(1)
    writer.moveCursor(1)
    expect(field.start).toBe('a👍🏽'.length)
    writer.moveCursor(-9)
    expect(field.start).toBe(0)
  })
})

describe('fingers on the own keyboard', () => {
  it('takes the nearest key, also between two rows and beside the letters', () => {
    expect(keyAt('letters', 0, 60, size).id).toBe('a')
    expect(keyAt('letters', 399, 1, size).id).toBe('p')
    expect(inKeys(200, 108, size)).toEqual([5, 2])
  })

  it('types with two thumbs that overlap', () => {
    touches.down(1, ...middle('h'), size)
    touches.down(2, ...middle('o'), size)
    touches.up(2)
    touches.up(1)
    expect(field.text).toBe('Ho')
  })

  it('gives the letters under a key that is held', () => {
    const [x, y] = middle('e')
    touches.down(1, x, y, size)
    vi.advanceTimersByTime(500)
    touches.move(1, [[x + 44, y - 40]])
    expect(touches.bubbles.find((b) => b.on)?.bubble?.variants?.slice(0, 3)).toEqual([
      'e',
      'é',
      'è',
    ])
    touches.up(1)
    expect(field.text).toBe('É')
  })

  it('keeps capitals after two taps on Shift', () => {
    writer.setShift(0)
    tap('shift')
    tap('shift')
    type('abc')
    expect(field.text).toBe('ABC')
  })

  it('makes capitals while Shift is held', () => {
    type('x')
    touches.down(1, ...middle('shift'), size)
    for (const c of 'ab') {
      touches.down(2, ...middle(c), size)
      touches.up(2)
    }
    touches.up(1)
    type('c')
    expect(field.text).toBe('XABc')
  })

  it('goes from 123 to a character and back in one move', () => {
    touches.down(1, ...middle('layer'), size)
    touches.move(1, [middle('?')])
    touches.up(1)
    expect(field.text).toBe('?')
    expect(writer.layer).toBe('letters')
  })

  it('moves the cursor with the space bar', () => {
    type('hallo')
    const [x, y] = middle('space')
    touches.down(1, x, y, size)
    vi.advanceTimersByTime(400)
    touches.move(1, [[x - 17, y]])
    touches.up(1)
    expect(field.start).toBe(3)
    expect(field.text).toBe('Hallo')
  })

  it('erases once for a tap on an iPhone, when the finger goes up, so that it can tick', () => {
    ticksOnLift = true
    type('abc')
    touches.down(1, ...middle('delete'), size)
    expect(field.text).toBe('Abc')
    touches.up(1)
    expect(field.text).toBe('Ab')
    // Held just long enough to begin with more, but let go before that.
    touches.down(1, ...middle('delete'), size)
    vi.advanceTimersByTime(450)
    touches.up(1)
    expect(field.text).toBe('A')
  })

  it('goes on erasing while delete is held', () => {
    type('hallo daar ')
    touches.down(1, ...middle('delete'), size)
    vi.advanceTimersByTime(3000)
    touches.up(1)
    expect(field.text).toBe('')
    vi.advanceTimersByTime(1000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('writes a word that a finger slides over', () => {
    const swipe = (word: string): void => {
      const ways = [...word].map(middle)
      touches.down(1, ...ways[0]!, size)
      ways.slice(1).forEach(([x, y], i) => {
        const [a, b] = ways[i]!
        touches.move(
          1,
          [1, 2, 3, 4].map((k): [number, number] => [a + ((x - a) * k) / 4, b + ((y - b) * k) / 4]),
        )
      })
      touches.up(1)
    }
    swipe('fijn')
    swipe('weekend')
    expect(field.text).toBe('Fijn weekend')
    writer.erase()
    expect(field.text).toBe('Fijn ')
  })

  it('keeps the key when the finger rolls a little, also for who taps beside the keys', () => {
    words.useLearned({ words: {}, pairs: {}, aim: [0.3, 0, 600] })
    const [x, y] = middle('d')
    // Beside the d, over the edge of the f: this person always does that.
    touches.down(1, x + 0.55 * 40, y, size)
    touches.move(1, [[x + 0.6 * 40, y + 2]])
    touches.up(1)
    expect(field.text).toBe('D')
  })

  it('goes to the key beside it when the finger slides there', () => {
    const [x, y] = middle('d')
    touches.down(1, x, y, size)
    vi.advanceTimersByTime(200)
    touches.move(1, [[x + 30, y]])
    touches.up(1)
    expect(field.text).toBe('F')
  })

  it('keeps the key of a quick tap that slips on', () => {
    const [x, y] = middle('d')
    touches.down(1, x, y, size)
    vi.advanceTimersByTime(60)
    touches.move(1, [[x + 30, y]])
    touches.up(1)
    expect(field.text).toBe('D')
  })

  it('takes the letter for a tap on the edge of Delete or Shift, when a word goes on with it', () => {
    const row = size.height / ROWS
    const edge = (id: string, across = 0): void => {
      touches.down(1, middle(id)[0] + across, 2.08 * row, size)
      touches.up(1)
    }
    type('vee')
    edge('l', 4)
    expect(field.text).toBe('Veel')
    type(' v')
    edge('a', -12)
    type('n ')
    expect(field.text).toBe('Veel van ')
    // In the middle it is always Delete, and so is every next one.
    tap('delete')
    edge('l', 4)
    expect(field.text).toBe('Veel va')
  })

  it('takes the letter that the word goes on with, for a tap between two keys', () => {
    type('morge')
    const [x, y] = middle('n')
    // Just over the edge of the m.
    touches.down(1, x + 0.54 * 40, y, size)
    touches.up(1)
    expect(field.text).toBe('Morgen')
    type(' ')
    // In the middle of a key it is always that one.
    type('morgem')
    expect(field.text).toBe('Morgen morgem')
  })

  it('takes the space bar after a whole word, for a tap on its edge', () => {
    type('morgen')
    const [x] = middle('b')
    touches.down(1, x, 2.96 * (size.height / ROWS), size)
    touches.up(1)
    expect(field.text).toBe('Morgen ')
  })

  it('does not cut a word off for a tap near the space bar', () => {
    type('te')
    const [x] = middle('v')
    touches.down(1, x, 2.82 * (size.height / ROWS), size)
    touches.up(1)
    type('reden')
    expect(field.text).toBe('Tevreden')
  })

  it('leaves a word that you type again after erasing the correction', () => {
    type('hoi vandag ')
    expect(field.text).toBe('Hoi vandaag ')
    for (let i = 0; i < 8; i++) tap('delete')
    expect(field.text).toBe('Hoi ')
    type('vandag ')
    expect(field.text).toBe('Hoi vandag ')
  })

  it('tells of Return', () => {
    tap('return')
    expect(onReturn).toHaveBeenCalledOnce()
  })
})

describe('answerOf', () => {
  it('reads numbers as the language writes them', () => {
    expect(answerOf('1.200,50 + 2 =', 'nl-NL')).toBe('1.202,5')
    expect(answerOf('1,200.50 + 2 =', 'en-GB')).toBe('1,202.5')
    expect(answerOf('2+3×4=', 'nl-NL')).toBe('14')
    expect(answerOf('10:4=', 'nl-NL')).toBe('2,5')
  })
  it('has none without a sum', () => {
    expect(answerOf('12=', 'nl-NL')).toBeNull()
    expect(answerOf('5:0=', 'nl-NL')).toBeNull()
    expect(answerOf('hoi', 'nl-NL')).toBeNull()
  })
})

describe('what it does more than the keyboard of a phone', () => {
  it('gives back what you erased', () => {
    type('ik kom morgen ')
    writer.erase(true)
    writer.erase(true)
    expect(field.text).toBe('Ik ')
    const back = writer.suggestions()[0]!
    expect(back).toMatchObject({ kind: 'back', text: 'kom morgen ' })
    writer.choose(back)
    expect(field.text).toBe('Ik kom morgen ')
    writer.erase(true)
    type('x')
    expect(writer.suggestions().some((s) => s.kind === 'back')).toBe(false)
  })

  it('erases words by sliding to the left from delete', () => {
    type('ik kom morgen ')
    const [x, y] = middle('delete')
    touches.down(1, x, y, size)
    touches.move(1, [[x - 50, y]])
    touches.up(1)
    vi.advanceTimersByTime(2000)
    expect(field.text).toBe('Ik ')
  })

  it('puts a word right that the cursor stands in', () => {
    field.replace('Tot vandag dan', 0, 0)
    field.select(7)
    writer.look()
    const [better] = writer.suggestions()
    expect(better).toMatchObject({ kind: 'swap', text: 'vandaag' })
    writer.choose(better!)
    expect(field.text).toBe('Tot vandaag dan')
  })

  it('has a number under the letters on top', () => {
    const [x, y] = middle('w')
    touches.down(1, x, y, size)
    vi.advanceTimersByTime(500)
    touches.up(1)
    expect(field.text).toBe('2')
  })

  it('knows the date of a day', () => {
    vi.setSystemTime(new Date(2026, 11, 29, 9))
    type('tot vrijdag')
    const date = writer.suggestions().find((s) => s.text.includes('januari'))!
    writer.choose(date)
    expect(field.text).toBe('Tot vrijdag 1 januari ')
  })

  it('has an answer to a question, only while nothing is typed', () => {
    replies = repliesTo('Kom je ook?', 'nl')
    writer.refresh()
    expect(writer.suggestions().map((s) => s.text)).toEqual(['Ja', 'Nee', 'Misschien'])
    type('h')
    expect(writer.suggestions().some((s) => s.kind === 'reply')).toBe(false)
    replies = []
  })
})

describe('repliesTo', () => {
  it.each([
    ['Dankjewel voor gisteren', 'Graag gedaan!'],
    ['Hoe laat ben je er?', 'Weet ik niet'],
    ['Kun je koffie meenemen?', 'Is goed'],
    ['Leuk! Wanneer kom je?', 'Weet ik niet'],
  ])('%s', (message, first) => {
    expect(repliesTo(message, 'nl')[0]).toBe(first)
  })
  it('says nothing when it does not know', () => {
    expect(repliesTo('Ik ben er over tien minuten', 'nl')).toEqual([])
    expect(repliesTo('Can you call me?', 'en')[0]).toBe('Sure')
  })
})

describe('dateOf', () => {
  const tuesday = new Date(2026, 11, 29)
  it('takes the next one, or the one of next week', () => {
    expect(dateOf('Vrijdag', 'tot ', tuesday)).toBe('Vrijdag 1 januari')
    expect(dateOf('dinsdag', '', tuesday)).toBe('dinsdag 5 januari')
    expect(dateOf('vrijdag', 'volgende week ', tuesday)).toBe('vrijdag 8 januari')
    expect(dateOf('Sunday', 'next week ', tuesday)).toBe('Sunday 10 January')
    expect(dateOf('vandaag', '', tuesday)).toBeNull()
  })
})

describe('typing faster', () => {
  it('has the rest of the sentence ready, and writes it with one tap', () => {
    phrases.read(['ik ben onderweg naar huis', 'Ben onderweg naar huis'])
    type('ik ben on')
    const phrase = writer.suggestions().find((s) => s.kind === 'phrase')
    expect(phrase?.text).toBe('onderweg naar huis')
    writer.choose(phrase!)
    expect(field.text).toBe('Ik ben onderweg naar huis ')
    phrases.read([])
  })

  it('learns how far beside the keys you tap', () => {
    const beside = (text: string): void => {
      for (const c of text) {
        const [x, y] = c === ' ' ? middle('space') : middle(c)
        touches.down(1, x + (c === ' ' ? 0 : 12), y, size)
        touches.up(1)
      }
    }
    expect(writer.aim[0]).toBe(0)
    for (let i = 0; i < 12; i++) beside('ik ben morgen weer thuis ')
    expect(writer.aim[0]).toBeGreaterThan(0.2)
    // On the edge of the next key it is still the letter that is meant.
    const [x, y] = middle('g')
    touches.down(1, x + 23, y, size)
    expect(touches.pressed).toEqual(['g'])
    touches.up(1)
  })

  it('takes back what you said last', () => {
    writer.insertSaid('tot morgen')
    writer.insertSaid('of toch niet')
    expect(field.text).toBe('Tot morgen of toch niet')
    writer.insertSaid('Wis dat.')
    expect(field.text).toBe('Tot morgen')
  })
})
