"""Builds the party platform game guide as a Word document, ready for PDF export.

The guide is written for the person running the event, not for a developer: what each game is, how a
round actually plays out, how long it takes, and an honest note on how funny it tends to be and why.
"""

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

BRAND = RGBColor(0x4F, 0x2B, 0xFF)
ACCENT = RGBColor(0xC2, 0x18, 0x5B)
INK = RGBColor(0x1B, 0x1F, 0x2A)
MUTED = RGBColor(0x5A, 0x62, 0x77)

GAMES = [
    {
        "emoji": "🧠",
        "name": "Quiz Show",
        "tagline": "Ten questions. Fastest correct answer wins most.",
        "players": "2–500",
        "time": "10–15 min",
        "fun": "★★★★☆  Very funny",
        "why_funny": (
            "The comedy is in the reveal. Everyone commits to an answer, the bar chart fills in, and "
            "the room finds out that four of them thought Greenland was the largest country. Nobody "
            "has to be clever to be funny — being confidently wrong is enough."
        ),
        "how": [
            "The host picks Quiz Show and presses start. A question appears on the big screen with four options.",
            "Players tap an answer on their phones. The faster they are, the more the answer is worth.",
            "When the timer runs out the answers score, the correct one lights up, and a short explanation appears.",
            "The standings appear between questions — this is the moment for the room to react.",
            "After ten questions the final table is up, and the host returns to the lobby for the next game.",
        ],
        "tips": [
            "Read the question aloud. Not everyone looks up from their phone in time.",
            "Use '+30s' the first time a room is slow, rather than skipping a question people are still answering.",
            "Pause if a senior person walks in mid-question. It buys goodwill and gets a laugh.",
        ],
        "best_for": "Opening the evening, or any room where people do not yet know each other.",
    },
    {
        "emoji": "🎭",
        "name": "Balderdash",
        "tagline": "Everyone writes a convincing lie about a real, ridiculous fact.",
        "players": "3–500",
        "time": "10–15 min",
        "fun": "★★★★★  The funniest of the five",
        "why_funny": (
            "This is the one that produces the stories people repeat the next morning. A good lie is "
            "funnier than a right answer, and the vote is public: the room finds out which of their "
            "colleagues has a talent for fabrication. The quiet person in accounts usually wins."
        ),
        "how": [
            "The host starts a round. The screen shows a strange but true fact with one piece missing.",
            "Every player types a fake answer that sounds plausible. There is no penalty for a terrible one.",
            "The host reveals all the answers anonymously, mixed in with the real one, and opens voting.",
            "Players vote for the answer they think is true. You get points for spotting the truth, and for every person your lie fooled.",
            "Scores are tallied and the round repeats.",
        ],
        "tips": [
            "Wait for most of the room before moving to the vote — the host screen shows how many answers are in.",
            "Use 'Show board' rather than reading answers out one by one; reading kills the pace.",
            "Defend a suspicious-looking answer out loud afterwards. That is where half the laughter lives.",
        ],
        "best_for": "Mid-evening, once people have had a drink and stopped being polite.",
    },
    {
        "emoji": "🗳️",
        "name": "Survey Showdown",
        "tagline": "Family Feud, but the survey was your own office.",
        "players": "4–500",
        "time": "15–20 min",
        "fun": "★★★★☆  Team-spirit funny",
        "why_funny": (
            "The joke is recognition. Nobody laughs at a clever answer; everybody laughs because the "
            "top answer was 'the printer' and they all thought it too. It also reliably exposes the "
            "one team that shares a brain."
        ),
        "how": [
            "Teams take turns. The captain buzzes in — only the captain, so the fastest thumb cannot carry a whole team.",
            "The team captain types a guess at the most popular answer.",
            "A correct answer reveals that slot and the team keeps going. A wrong one strikes.",
            "Three strikes and the other team gets a chance to steal the board.",
            "The survey is revealed in full at the end of each round, including the answers nobody guessed.",
        ],
        "tips": [
            "Set up the teams before you start, and give them names — named teams try harder.",
            "Remind the room that only the captain buzzes, or the fastest phone wins every face-off.",
            "Let the other team argue about the steal. Do not referee it too quickly.",
        ],
        "best_for": "A larger room, or any evening that has already split into teams.",
    },
    {
        "emoji": "🎨",
        "name": "Draw & Guess",
        "tagline": "One person draws with a finger. Everyone else shouts at their phone.",
        "players": "3–500",
        "time": "10–15 min",
        "fun": "★★★★★  Reliably chaotic",
        "why_funny": (
            "The drawing is the joke, and the medium guarantees it. A finger on a phone screen cannot do "
            "subtlety, so the host screen ends up with a stick figure labelled 'team building'. Fastest "
            "guesser wins, which turns the room into a shouting gallery."
        ),
        "how": [
            "The chosen drawer picks one of three words on their phone.",
            "They draw it with a finger. Every stroke appears on the big screen as they draw.",
            "Everyone else types guesses. The first correct guess scores, and the drawer scores too.",
            "The word is revealed, including everyone's wrong guesses, which is the best bit.",
            "Three rounds, rotating the drawer.",
        ],
        "tips": [
            "Pick people who will not take it seriously. A good drawer ruins the round.",
            "Have the drawer describe the drawing out loud after the reveal, never during.",
            "Use 'Undo' rather than starting over — the mess is part of the fun.",
        ],
        "best_for": "Breaking a slump, or right after something competitive and tense.",
    },
    {
        "emoji": "🕵️",
        "name": "Guess the Colleague",
        "tagline": "Anonymous fun facts about the people in the room.",
        "players": "5–500, needs submissions first",
        "time": "10–15 min",
        "fun": "★★★★☆  Warm, occasionally devastating",
        "why_funny": (
            "It is funny because it is specific. Generic icebreakers fail; 'this person once got stuck "
            "in a revolving door for eleven minutes' does not. The laughter is affectionate, and people "
            "leave knowing something real about each other."
        ),
        "how": [
            "Before the event: the host creates a submission link and shares it with the people who will attend.",
            "Each person submits one fun fact about themselves. The host approves the ones to use.",
            "In the game, a fact appears anonymously and the room guesses which colleague it belongs to.",
            "The reveal shows who it was, and points go to everyone who guessed right.",
            "The host moves to the next fact when the room has reacted.",
        ],
        "tips": [
            "This is the one game that will not start on an empty room — collect and approve facts first.",
            "Ask people for something they would not otherwise mention at work. 'I have three cats' is not a fact; 'I was in a cat calendar' is.",
            "Read the approved list beforehand and remove anything that might embarrass its author.",
            "Close the evening with this. It ends warm rather than tribal.",
        ],
        "best_for": "Closing the evening, or a team that has just been through a reorg.",
    },
]

SUGGESTED_RUNS = [
    (
        "Forty minutes",
        "Quiz Show only",
        "One game, two rounds' worth of questions if you want to fill the time. Fast to set up, needs "
        "no preparation from the room.",
    ),
    (
        "An hour and a half",
        "Quiz Show → Balderdash → Draw & Guess",
        "A warm-up, the funniest game at the peak of the evening, then something physical and silly to "
        "burn off the competitive energy.",
    ),
    (
        "A full evening",
        "Survey Showdown → Balderdash → Draw & Guess → Guess the Colleague",
        "Teams first while people are still standing, then two rounds of laughter, then the warm finish. "
        "Collect the colleague facts a week ahead.",
    ),
]


def shade(cell, hex_fill: str) -> None:
    element = OxmlElement("w:shd")
    element.set(qn("w:val"), "clear")
    element.set(qn("w:color"), "auto")
    element.set(qn("w:fill"), hex_fill)
    cell._tc.get_or_add_tcPr().append(element)


def no_borders(table) -> None:
    tbl = table._tbl
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        node = OxmlElement(f"w:{edge}")
        node.set(qn("w:val"), "nil")
        borders.append(node)
    tbl.tblPr.append(borders)


def heading(doc, text: str, size: int = 26, color=INK, space_before: int = 0, space_after: int = 6):
    paragraph = doc.add_paragraph()
    paragraph.paragraph_format.space_before = Pt(space_before)
    paragraph.paragraph_format.space_after = Pt(space_after)
    run = paragraph.add_run(text)
    run.bold = True
    run.font.size = Pt(size)
    run.font.color.rgb = color
    return paragraph


def body(doc, text: str, size: int = 10.5, color=INK, space_after: int = 6, italic: bool = False):
    paragraph = doc.add_paragraph()
    paragraph.paragraph_format.space_after = Pt(space_after)
    paragraph.paragraph_format.line_spacing = 1.18
    run = paragraph.add_run(text)
    run.font.size = Pt(size)
    run.font.color.rgb = color
    run.italic = italic
    return paragraph


def bullet(doc, text: str, size: int = 10.5):
    paragraph = doc.add_paragraph(style="List Bullet")
    paragraph.paragraph_format.space_after = Pt(3)
    paragraph.paragraph_format.line_spacing = 1.12
    run = paragraph.add_run(text)
    run.font.size = Pt(size)
    run.font.color.rgb = INK
    return paragraph


def numbered(doc, index: int, text: str, size: int = 10.5):
    paragraph = doc.add_paragraph()
    paragraph.paragraph_format.space_after = Pt(4)
    paragraph.paragraph_format.left_indent = Inches(0.32)
    paragraph.paragraph_format.first_line_indent = Inches(-0.32)
    paragraph.paragraph_format.line_spacing = 1.15
    lead = paragraph.add_run(f"{index}.  ")
    lead.bold = True
    lead.font.size = Pt(size)
    lead.font.color.rgb = BRAND
    run = paragraph.add_run(text)
    run.font.size = Pt(size)
    run.font.color.rgb = INK
    return paragraph


def rule(doc, color: str = "D9DCE6"):
    paragraph = doc.add_paragraph()
    paragraph.paragraph_format.space_before = Pt(4)
    paragraph.paragraph_format.space_after = Pt(8)
    pPr = paragraph._p.get_or_add_pPr()
    borders = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), "6")
    bottom.set(qn("w:color"), color)
    borders.append(bottom)
    pPr.append(borders)


def page_break(doc):
    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)


def build() -> Document:
    doc = Document()

    section = doc.sections[0]
    section.top_margin = Inches(0.85)
    section.bottom_margin = Inches(0.8)
    section.left_margin = Inches(0.95)
    section.right_margin = Inches(0.95)

    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(10.5)
    normal.font.color.rgb = INK
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")

    # ---------------- cover ----------------
    heading(doc, "PARTY PLATFORM", 12, BRAND, space_after=2)
    heading(doc, "The Game Guide", 40, INK, space_before=4, space_after=4)
    body(
        doc,
        "Five games, one projector, everybody's phone. How each one plays, how long it takes, "
        "and how funny it actually is.",
        13,
        MUTED,
        space_after=18,
    )
    rule(doc, "4F2BFF")

    body(
        doc,
        "This guide is for whoever is running the evening. It assumes nothing technical: if you can "
        "open a web page and cast it to a screen, you can run all five games.",
        11,
        MUTED,
        space_after=14,
    )

    heading(doc, "The five games at a glance", 16, INK, space_before=6, space_after=8)

    table = doc.add_table(rows=1, cols=4)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    no_borders(table)
    widths = [Inches(1.9), Inches(1.0), Inches(1.1), Inches(2.6)]
    headers = ["Game", "Players", "Runs", "How funny"]
    for index, cell in enumerate(table.rows[0].cells):
        cell.width = widths[index]
        cell.text = ""
        paragraph = cell.paragraphs[0]
        run = paragraph.add_run(headers[index])
        run.bold = True
        run.font.size = Pt(9.5)
        run.font.color.rgb = BRAND
        shade(cell, "EEF0F7")

    for game in GAMES:
        row = table.add_row().cells
        values = [game["name"], game["players"].split(",")[0], game["time"], game["fun"]]
        for index, cell in enumerate(row):
            cell.width = widths[index]
            cell.text = ""
            paragraph = cell.paragraphs[0]
            paragraph.paragraph_format.space_after = Pt(3)
            run = paragraph.add_run(values[index])
            run.font.size = Pt(9.5)
            run.font.color.rgb = INK
            if index == 3:
                run.font.color.rgb = ACCENT

    page_break(doc)

    # ---------------- how to run an evening ----------------
    heading(doc, "Running an evening", 24, INK, space_after=4)
    rule(doc, "4F2BFF")

    heading(doc, "Setting up (about two minutes)", 15, INK, space_before=8, space_after=6)
    for index, text in enumerate(
        [
            "Put the host screen on the projector or the big TV. A laptop is easiest; sign in with the host credentials.",
            "Give the room a name and create it. A four-letter code and a QR square fill the screen.",
            "Everyone scans the QR code with their phone camera and types a name. No app, no account, no email.",
            "Wait until most of the room is in the player list, then start the first game.",
        ],
        1,
    ):
        numbered(doc, index, text)

    heading(doc, "Between games", 15, INK, space_before=12, space_after=6)
    body(
        doc,
        "Scores accumulate across every game in the same room, so one room code runs the whole evening. "
        "When a game finishes, press 'Back to the lobby' to return to the game picker — the running "
        "total is kept.",
    )

    heading(doc, "Three suggested evenings", 15, INK, space_before=12, space_after=8)
    for label, plan, why in SUGGESTED_RUNS:
        paragraph = doc.add_paragraph()
        paragraph.paragraph_format.space_after = Pt(2)
        lead = paragraph.add_run(label + " · ")
        lead.bold = True
        lead.font.size = Pt(11)
        lead.font.color.rgb = BRAND
        run = paragraph.add_run(plan)
        run.bold = True
        run.font.size = Pt(11)
        run.font.color.rgb = INK
        body(doc, why, 10.5, MUTED, space_after=10)

    heading(doc, "Things that go wrong, and what to do", 15, INK, space_before=8, space_after=6)
    for problem, fix in [
        (
            "'Guess the Colleague' will not start",
            "It needs fun facts first: create a submission link, have people fill it in, and approve the ones you want to use.",
        ),
        (
            "Someone's phone has gone to sleep",
            "They can reopen the page and rejoin with the same room code. Their score is kept.",
        ),
        (
            "A question is dragging",
            "Use 'Skip question' to move on, or '+30s' to give a slow room more time. Both are on the host screen.",
        ),
        (
            "The room is too loud to hear you",
            "The big screen is the source of truth. Point at it instead of talking over the room.",
        ),
    ]:
        paragraph = doc.add_paragraph()
        paragraph.paragraph_format.space_after = Pt(1)
        run = paragraph.add_run(problem)
        run.bold = True
        run.font.size = Pt(10.5)
        run.font.color.rgb = INK
        body(doc, fix, 10.5, MUTED, space_after=8)

    # ---------------- one page per game ----------------
    for game in GAMES:
        page_break(doc)

        heading(doc, f"{game['emoji']}  {game['name']}", 26, INK, space_after=2)
        body(doc, game["tagline"], 12.5, MUTED, space_after=6, italic=True)

        meta = doc.add_paragraph()
        meta.paragraph_format.space_after = Pt(4)
        for label, value in [
            ("Players  ", game["players"]),
            ("     Runs  ", game["time"]),
            ("     How funny  ", game["fun"]),
        ]:
            run_label = meta.add_run(label)
            run_label.font.size = Pt(9.5)
            run_label.font.color.rgb = MUTED
            run_value = meta.add_run(value)
            run_value.font.size = Pt(9.5)
            run_value.bold = True
            run_value.font.color.rgb = ACCENT if "funny" in label else INK

        rule(doc, "E2E5EE")

        heading(doc, "How a round plays out", 14, INK, space_before=4, space_after=6)
        for index, step in enumerate(game["how"], 1):
            numbered(doc, index, step)

        heading(doc, "Why it is funny", 14, INK, space_before=10, space_after=6)
        body(doc, game["why_funny"], 10.5, INK, space_after=8)

        heading(doc, "Running it well", 14, INK, space_before=6, space_after=6)
        for tip in game["tips"]:
            bullet(doc, tip)

        paragraph = doc.add_paragraph()
        paragraph.paragraph_format.space_before = Pt(10)
        run = paragraph.add_run("Best for  ")
        run.bold = True
        run.font.size = Pt(10.5)
        run.font.color.rgb = BRAND
        run = paragraph.add_run(game["best_for"])
        run.font.size = Pt(10.5)
        run.font.color.rgb = MUTED
        run.italic = True

    # ---------------- closing ----------------
    page_break(doc)
    heading(doc, "How funny are they, really?", 24, INK, space_after=4)
    rule(doc, "4F2BFF")
    body(
        doc,
        "The ratings above are not marketing. They come from how each game actually lands in a room, "
        "and they are worth reading before you pick.",
        10.5,
        MUTED,
        space_after=12,
    )

    for game in sorted(GAMES, key=lambda g: g["fun"], reverse=True):
        paragraph = doc.add_paragraph()
        paragraph.paragraph_format.space_after = Pt(1)
        run = paragraph.add_run(game["name"])
        run.bold = True
        run.font.size = Pt(11.5)
        run.font.color.rgb = INK
        run = paragraph.add_run("   " + game["fun"].split()[0])
        run.font.size = Pt(11.5)
        run.font.color.rgb = ACCENT
        tagline = doc.add_paragraph()
        tagline.paragraph_format.space_after = Pt(0)
        tagline.paragraph_format.left_indent = Inches(0.0)
        run = tagline.add_run(game["fun"].split(None, 1)[1] if " " in game["fun"] else "")
        run.font.size = Pt(9.5)
        run.italic = True
        run.font.color.rgb = MUTED
        body(doc, game["why_funny"], 10.5, MUTED, space_after=12)

    heading(doc, "One piece of advice", 16, INK, space_before=8, space_after=6)
    body(
        doc,
        "Pick the game for the room you have, not the room you hoped for. A room of people who barely "
        "know each other will play Quiz Show happily and Balderdash reluctantly. A room that has already "
        "laughed together will make Balderdash the best twenty minutes of the week. Guess the Colleague "
        "only works when people actually sent in facts — check that before the evening starts, not "
        "when you are standing in front of everyone.",
        11,
        INK,
    )

    return doc


if __name__ == "__main__":
    document = build()
    document.save("party-game-guide.docx")
    print("wrote party-game-guide.docx")
