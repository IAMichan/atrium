import { describe, expect, it } from 'vitest'
import { Phrases } from './phrases'
import { writtenAs } from './said'

describe('the rest of a sentence', () => {
  const phrases = new Phrases()
  phrases.read([
    'Ik ben onderweg naar huis',
    'ben onderweg naar huis!',
    'Ik ben er over tien minuten',
    'Ik ben er over tien minuten. Zet jij de koffie aan?',
    'Kan ik je zo even terugbellen?',
    'Ik zit in een meeting, kan ik je zo even terugbellen',
    'Zie https://atrium.example/ik/ben/er',
  ])

  it.each([
    ['', 'Ka', null], // written once at the start
    ['', 'ik', 'Ik ben er over tien'],
    ['Ik ben ', 'on', 'onderweg naar huis'],
    ['Ik ben ', 'er', 'er over tien minuten'],
    ['ik ben er ', '', 'over tien minuten'],
    ['Hoi! Kan ik ', '', 'je zo even terugbellen'],
    ['Zet jij de ', '', null],
    ['iets anders ', 'q', null],
  ])('after "%s" with "%s"', (before, typed, expected) => {
    expect(phrases.after(before, typed)).toBe(expected)
  })

  it('knows nothing without messages', () => {
    expect(new Phrases().after('Ik ben ')).toBeNull()
  })
})

describe('what you say', () => {
  it.each([
    ['hoe laat ben je er vraagteken', 'hoe laat ben je er?'],
    ['ja komma dat is goed', 'ja, dat is goed'],
    ['Hallo, nieuwe regel, tot morgen.', 'Hallo\nTot morgen.'],
    ['tot morgen punt', 'tot morgen.'],
    ['dat is een goed punt', 'dat is een goed punt'],
    ['see you there exclamation mark', 'see you there!'],
    ['Wis dat.', null],
    ['ik wis dat even', 'ik wis dat even'],
  ])('writes "%s"', (said, written) => {
    expect(writtenAs(said)).toBe(written)
  })
})
