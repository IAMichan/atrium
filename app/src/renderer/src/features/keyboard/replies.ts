/*
 * Short answers to the last message, for an empty field. Only from the words in it: nothing is
 * sent anywhere. The answers stand in one string with a | between them, because the text of the
 * app itself is translated and these have to stay in the language of the chat.
 */
const NL: [asks: RegExp, answers: string][] = [
  [/\b(dank\s?je|dankjewel|dank u|bedankt|thanks|thx)\b/, 'Graag gedaan!|Geen probleem!|👍'],
  [/\b(gefeliciteerd|proficiat)\b/, 'Dank je wel!|Bedankt! 🎉|❤️'],
  [/\b(welterusten|slaap lekker|truste)\b/, 'Slaap lekker!|Welterusten!|😴'],
  [/\b(goede\s?morgen|goeiemorgen)\b/, 'Goedemorgen!|Hoi!|☀️'],
  [/\bhoe (gaat|is) het\b|\balles goed\b/, 'Goed, met jou?|Prima!|Gaat wel'],
  [/\b(sorry|spijt me)\b/, 'Geeft niet!|Geen probleem!|Maakt niet uit'],
  [/\btot (zo|straks|dan|morgen|later)\b[ .!]*$/, 'Tot dan!|👍|Is goed'],
  [
    /^(?:[^?]*[.!,] )?(en |maar )?(wat|waar|wanneer|wie|hoe|hoeveel|waarom|welke?)\b.*\?\s*$/s,
    'Weet ik niet|Even kijken|Goede vraag',
  ],
  [/\b(kun|kan|wil|zou) (je|jij|u|jullie)\b.*\?\s*$/s, 'Is goed|Nu even niet|Ja, hoor'],
  [/\?\s*$/, 'Ja|Nee|Misschien'],
]
const EN: typeof NL = [
  [/\b(thank you|thanks|thx|cheers)\b/, "You're welcome!|No problem!|👍"],
  [/\b(congratulations|congrats|happy birthday)\b/, 'Thank you!|Thanks! 🎉|❤️'],
  [/\b(good night|sleep well)\b/, 'Good night!|Sleep well!|😴'],
  [/\bgood morning\b/, 'Good morning!|Hi!|☀️'],
  [/\bhow are you\b|\bhow's it going\b/, 'Good, and you?|Great!|Not bad'],
  [/\bsorry\b/, "Don't worry!|No problem!|It's fine"],
  [/\bsee you\b[^?]*$/, 'See you!|👍|Sounds good'],
  [
    /^(?:[^?]*[.!,] )?(and |but |so )?(what|where|when|who|how|why|which)\b.*\?\s*$/s,
    "I don't know|Let me check|Good question",
  ],
  [/\b(can|could|would|will) you\b.*\?\s*$/s, 'Sure|Not right now|Yes, of course'],
  [/\?\s*$/, 'Yes|No|Maybe'],
]

export function repliesTo(message: string, language: 'nl' | 'en'): string[] {
  const text = message.trim().toLowerCase()
  const answers = (language === 'nl' ? NL : EN).find(([asks]) => asks.test(text))?.[1]
  return answers?.split('|') ?? []
}
