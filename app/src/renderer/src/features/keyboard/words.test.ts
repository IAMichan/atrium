import { beforeEach, describe, expect, it } from 'vitest'
import en from './data/en.json'
import nl from './data/nl.json'
import { middleOf, stripAccents, Words, type Point, type WordList } from './words'

const words = new Words()
words.load(nl as unknown as WordList)
words.load(en as unknown as WordList)

/** Types a sentence, and gives it back as the keyboard would leave it. */
function typed(sentence: string): string {
  const out: string[] = []
  for (const word of sentence.split(' ')) {
    words.readContext(out.map((w) => `${w} `).join(''))
    out.push(words.correct(word) ?? word)
  }
  return out.join(' ')
}
const swiped = (word: string, before = ''): string[] => {
  words.readContext(before)
  const letters = [...word].map((c) => middleOf(c)!)
  const way = letters.flatMap((p, i): Point[] => {
    const to = letters[i + 1]
    if (!to) return [p]
    return [0, 1, 2, 3].map((k): Point => [
      p[0] + ((to[0] - p[0]) * k) / 4,
      p[1] + ((to[1] - p[1]) * k) / 4,
    ])
  })
  return words.swipe(way)
}

describe('the words of the keyboard', () => {
  beforeEach(() => {
    words.languages = 'both'
    words.useLearned({ words: {}, pairs: {} })
  })

  it.each([
    ['ik bem er morgem', 'ik ben er morgen'],
    ['ikben thuis', 'ik ben thuis'],
    ['tot vandag', 'tot vandaag'],
    ['we gaan naar amsterdam', 'we gaan naar Amsterdam'],
    ['see you tomorow', 'see you tomorrow'],
    ['dat is oke', 'dat is oké'],
  ])('puts right %s', (from, to) => {
    expect(typed(from)).toBe(to)
  })

  it.each([
    'ik ben in de meeting',
    'dat is awesome',
    'een verjaardagstaart',
    'doe maar rustig aan',
    'OV of NS',
    'S',
    'optie q',
  ])('leaves %s', (sentence) => {
    expect(typed(sentence)).toBe(sentence)
  })

  it('looks at where the finger was', () => {
    words.readContext('ik ')
    const near = [...'hen'].map((c): Point => middleOf(c)!)
    // Between the h and the b, a little lower.
    near[0] = [near[0]![0] - 0.35, near[0]![1] + 0.5]
    expect(words.correct('hen', near)).toBe('ben')
  })

  it('keeps the capitals of what was typed', () => {
    words.readContext('')
    expect(words.correct('Vandag')).toBe('Vandaag')
    expect(words.correct('VANDAG')).toBe('VANDAAG')
  })

  it('knows a word of your own after a few times', () => {
    words.readContext('')
    expect(words.isKnown('frobnik')).toBe(false)
    for (let i = 0; i < 3; i++) words.learn('frobnik')
    expect(words.isKnown('frobnik')).toBe(true)
    expect(words.correct('frobnik')).toBeNull()
    expect(words.complete('frob', 3)).toContain('frobnik')
  })

  it('spells a word from a swipe', () => {
    expect(swiped('morgen')[0]).toBe('morgen')
    expect(swiped('weekend', 'fijn ')[0]).toBe('weekend')
    expect(swiped('tomorrow', 'see you ')[0]).toBe('tomorrow')
  })

  it('suggests what often comes next', () => {
    words.readContext('')
    expect(words.next('', true)).toEqual(['Ik', 'De', 'Het'])
    expect(words.next('goede', false)).toHaveLength(3)
    words.learnPair('hoi', 'Sanne')
    words.learnPair('hoi', 'Sanne')
    words.learn('sanne', 3)
    expect(words.next('hoi', false).map((w) => w.toLowerCase())).toContain('sanne')
  })

  it('only knows the language that you chose', () => {
    words.languages = 'nl'
    words.readContext('')
    expect(words.isKnown('tomorrow')).toBe(false)
    words.languages = 'en'
    expect(words.isKnown('tomorrow')).toBe(true)
  })

  it('knows the names and words of the chat that is open', () => {
    const chat = {
      texts: ['Is Joske er ook?', 'De Kwibus is dicht', 'dan niet naar de Kwibus', 'eenmalg'],
      mine: ['dan niet naar de Kwibus'],
      names: ['Wendelmoet Prins'],
    }
    words.useChat(chat)
    words.readContext('naar de ')
    expect(words.isKnown('kwibus')).toBe(true)
    expect(words.isKnown('eenmalg')).toBe(false)
    expect(words.complete('Kwi', 3)[0]).toBe('Kwibus')
    expect(words.next('de', false)).toContain('Kwibus')
    expect(words.correct('wendelmoet')).not.toBe('wendelmoet')
    expect(words.correct('kwibus')).toBe('Kwibus')
    expect(words.complete('wendel', 3)).toContain('Wendelmoet')
    words.useChat(null)
    expect(words.isKnown('kwibus')).toBe(false)
  })

  it('expects the language of the chat', () => {
    const texts = ['Are you coming tonight?', 'I will be there at eight', 'See you then']
    words.useChat({ texts, mine: [], names: [] })
    words.readContext('')
    expect(words.next('', true)[0]).toBe('I')
    words.useChat(null)
    words.readContext('')
    expect(words.next('', true)[0]).toBe('Ik')
  })

  it.each([
    ['ik wordt', 'ik word'],
    ['hij vind', 'hij vindt'],
    ['ik vind', 'ik vind'],
    ['wat vind jij', 'wat vind jij'],
  ])('writes the ending of %s', (from, to) => {
    expect(typed(from)).toBe(to)
  })

  it('takes the marks off letters', () => {
    expect(stripAccents('Één')).toBe('een')
  })
})
