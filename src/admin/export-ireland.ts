import { Brevet } from "../types";
import { dateStringToNum } from "../date";
import { countByKey, makeCollisionSafeObjectID } from "./id-utils";
import { checkOk, formatError, readJson, ResponseError } from "./fetch-utils";

const country = "Ireland";

const SITE = "https://www.audaxireland.org";
const CALENDAR_PAGE = `${SITE}/events-calendar/`;
const PAGES_API = `${SITE}/wp-json/wp/v2/pages`;

type Location = {
  name: string;
  lat: number;
  lng: number;
  date: string; // dd/mm/yyyy
  distance: string;
  county: string;
  url: string; // relative
};

type Row = {
  date: string; // dd/mm/yyyy
  name: string;
  url: string;
  distances: number[];
  county: string;
  ascent: number;
};

type Detail = {
  start?: string;
  organiser?: string;
  club?: string;
  mail?: string;
};

function decodeEntities(text: string) {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
      String.fromCodePoint(parseInt(n, 16)),
    )
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'");
}

function stripTags(html: string) {
  return decodeEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The calendar page embeds the map markers as `var locations=[{...}];`
 */
function parseLocations(html: string): Location[] | undefined {
  // it's part of a larger `var a=[...],b=...` declaration, so don't rely on a `;`
  const match = /var locations=(\[[\s\S]*?\}\])(?=[,;])/.exec(html);
  return match ? JSON.parse(match[1]) : undefined;
}

/**
 * The calendar page renders every ride (one row per date) in `.aij-calendar-table`
 */
function parseRows(html: string): Row[] {
  const rows: Row[] = [];
  for (const [, tr] of html.matchAll(
    /<tr>(\s*<td>\d{2}\/\d{2}\/\d{4}<\/td>[\s\S]*?)<\/tr>/g,
  )) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(
      (m) => m[1],
    );
    if (cells.length < 4) continue;
    const link = /<a href="([^"]+)">([\s\S]*?)<\/a>/.exec(cells[1]);
    if (!link) continue;
    const ascent = /([\d,]+) m elevation gain/.exec(cells[1]);
    rows.push({
      date: stripTags(cells[0]),
      name: stripTags(link[2]).replace(/\s*\([^)]*km details[^)]*\)\s*$/, ""),
      url: link[1],
      distances: (stripTags(cells[2]).match(/\d+/g) || []).map(Number),
      county: stripTags(cells[3]),
      ascent: ascent ? parseInt(ascent[1].replace(/,/g, ""), 10) : 0,
    });
  }
  return rows;
}

/**
 * Each event has a page whose content is a list of `Label: value` paragraphs, with
 * slightly different labels per event. They are all available through the WordPress
 * REST API in a few requests.
 */
function paragraphFields(html: string) {
  // some pages put several `Label: value` lines in one paragraph, separated by <br>
  const paragraphs = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].flatMap(
    (m) => m[1].split(/<br\s*\/?>/i).map(stripTags),
  );
  return (label: RegExp) => {
    for (const text of paragraphs) {
      const value = new RegExp(`^(?:${label.source})\\s*:\\s*(.+)$`, "i")
        .exec(text)?.[1]
        ?.trim();
      // "Start: 8.00am" is a time, not a place
      if (value && !/^\d{1,2}[.:]\d{2}\s*(am|pm)?$/i.test(value)) return value;
    }
  };
}

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

/**
 * "3 July 2027" or "Saturday 3rd July 2027" to "03/07/2027"
 */
function parseDate(text: string) {
  const match = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})/i.exec(text);
  const month = match ? MONTHS.indexOf(match[2].toLowerCase()) + 1 : 0;
  if (!match || !month) return undefined;
  return [match[1].padStart(2, "0"), String(month).padStart(2, "0"), match[3]].join("/");
}

/**
 * The event page has the date, but not every page has the distance and county,
 * those come from the copy of the calendar in the API (which can be a few days
 * older), then from the page badges and title.
 */
function parseEvent(page: Page, copy: Row | undefined): Row | undefined {
  const html = page.content.rendered;
  const field = paragraphFields(html);
  const date = parseDate(field(/Event date/) || "");
  if (!date) return undefined;
  const numbers = (text = "") =>
    [...new Set((text.match(/\d+/g) || []).map(Number))]
      .filter((n) => n >= 50)
      .sort((a, b) => a - b);
  const badges = /class="[^"]*aij-event-badges[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] || "";
  const distances = [
    numbers(field(/Distance/)),
    copy?.distances || [],
    numbers([...badges.matchAll(/<span>([^<]*km)<\/span>/g)].map((m) => m[1]).join(" ")),
    numbers(stripTags(page.title.rendered)),
  ].find((list) => list.length);
  return {
    date,
    name: copy?.name || stripTags(page.title.rendered),
    url: page.link,
    distances: distances || [],
    county: field(/Starting county|Start county/) || copy?.county || "",
    ascent: 0,
  };
}

function parseDetail(html: string): Detail {
  const field = paragraphFields(html);
  return {
    start: field(
      /Start Location|Start Point|Start\/Finish|Start Venue|Start|Location/,
    ),
    organiser: field(/Organiser/),
    club: field(/Organising Club/),
    mail: /href="mailto:([^"?]+)/i.exec(html)?.[1],
  };
}

type Page = {
  link: string;
  title: { rendered: string };
  content: { rendered: string };
};

/**
 * The REST API isn't behind the bot check of the calendar page.
 */
async function fetchPages(): Promise<Page[]> {
  const pages: Page[] = [];
  for (let page = 1, totalPages = 1; page <= totalPages; page++) {
    const response = await fetch(
      `${PAGES_API}?per_page=100&page=${page}&_fields=link,title,content`,
    ).then(checkOk);
    totalPages = Number(response.headers.get("x-wp-totalpages")) || 1;
    pages.push(...(await readJson<Page[]>(response)));
  }
  return pages;
}

/**
 * The calendar page has the elevation and up-to-date map markers, but sometimes
 * serves a bot check instead ("One moment, please..."). Rides don't depend on it.
 */
async function fetchCalendar() {
  try {
    const res = await fetch(CALENDAR_PAGE).then(checkOk);
    const html = await res.text();
    const rows = parseRows(html);
    const locations = parseLocations(html);
    if (rows.length === 0 || !locations) {
      throw new ResponseError("content", "No rides in calendar table", res, html);
    }
    return { rows, locations };
  } catch (error) {
    console.warn(
      `Ireland: calendar page unavailable, continuing without elevation\n${formatError(error)}`,
    );
  }
}

/**
 * The calendar lists the rides of the current Audax year, which starts on 1 November.
 */
function seasonStart(now: Date) {
  const year = now.getMonth() >= 10 ? now.getFullYear() : now.getFullYear() - 1;
  return year * 10000 + 1101;
}

function absolute(url: string) {
  return new URL(url, SITE).href;
}

function toBrevets(
  rows: Row[],
  locations: Location[],
  details: Map<string, Detail>,
): Brevet[] {
  // the map only has one marker per event page and date, other editions of the
  // same event take place at the same start, so fall back to any marker of the page.
  // Marker urls don't have the trailing slash of the page links.
  const withoutSlash = (url: string) => absolute(url).replace(/\/$/, "");
  const locationByUrl = new Map(locations.map((l) => [withoutSlash(l.url), l]));

  // some rows only say "See event details", reuse the distance of another edition
  const distancesByUrl = new Map(
    rows.filter((r) => r.distances.length).map((r) => [r.url, r.distances]),
  );

  const prepared = rows.flatMap((row) => {
    const [day, month, year] = row.date.split("/");
    const dateNumber = dateStringToNum(`${year}-${month}-${day}`);
    const site = absolute(row.url);
    const detail = details.get(site);
    const location = locationByUrl.get(withoutSlash(site));
    return (
      row.distances.length ? row.distances : distancesByUrl.get(row.url) || [0]
    ).map((distance) => ({
      row,
      distance,
      dateNumber,
      site,
      detail,
      location,
      baseObjectID: [
        row.date,
        distance,
        country,
        detail?.start || row.county || row.name,
      ].join("__"),
    }));
  });

  const counts = countByKey(prepared.map((x) => x.baseObjectID));

  return prepared.map(
    ({ row, distance, dateNumber, site, detail, location, baseObjectID }) => ({
      objectID: makeCollisionSafeObjectID(baseObjectID, counts, row.name),
      date: row.date,
      dateNumber,
      distance,
      name: row.name,
      country,
      region: row.county,
      city: detail?.start || row.county,
      _geoloc: location
        ? [{ lat: location.lat, lng: location.lng }]
        : undefined,
      site,
      mail: detail?.mail,
      club: detail?.club || detail?.organiser || "",
      ascent: row.ascent || undefined,
      meta: { ...row, ...detail },
    }),
  );
}

const toNum = (date: string) => {
  const [day, month, year] = date.split("/");
  return dateStringToNum(`${year}-${month}-${day}`);
};

export async function getData() {
  console.log("Fetching Ireland brevets...");
  const [pages, calendar] = await Promise.all([fetchPages(), fetchCalendar()]);

  const start = seasonStart(new Date());
  const events = pages.filter(
    (p) => p.link.includes("/events-calendar/gazetteer/") && !p.link.includes("permanent"),
  );
  const details = new Map(events.map((p) => [p.link, parseDetail(p.content.rendered)]));
  // the API also has a copy of the calendar page, a few days older
  const calendarCopy = pages.find((p) => p.link === CALENDAR_PAGE)?.content.rendered || "";
  const copyRows = new Map(parseRows(calendarCopy).map((r) => [absolute(r.url), r]));
  const rows = events
    .map((p) => parseEvent(p, copyRows.get(p.link)))
    .filter((row): row is Row => row !== undefined && toNum(row.date) >= start);
  if (rows.length === 0) {
    throw new Error("No upcoming rides in the event pages");
  }

  const locations = calendar?.locations || parseLocations(calendarCopy) || [];

  if (calendar) {
    const key = (r: Row) => `${absolute(r.url)}|${r.date}`;
    const ascents = new Map(calendar.rows.map((r) => [key(r), r.ascent]));
    for (const row of rows) row.ascent = ascents.get(key(row)) || 0;
    const found = new Set(rows.map(key));
    const missing = calendar.rows.filter((r) => !found.has(key(r)));
    if (missing.length) {
      console.warn(
        `Ireland: ${missing.length} calendar rides not found in the event pages: ${missing
          .map((r) => `${r.date} ${r.name}`)
          .join(", ")}`,
      );
    }
  }

  return toBrevets(rows, locations, details);
}
