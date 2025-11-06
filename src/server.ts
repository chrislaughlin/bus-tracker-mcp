// src/server.ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const API = {
  homeToBar: 'https://bus-tracker-beta.vercel.app/api/departures?direction=homeToBar',
  barToHome: 'https://bus-tracker-beta.vercel.app/api/departures?direction=barToHome',
} as const;

/** A very tolerant normalizer for unknown JSON shapes. */

interface RawDepartureItem {
    departureTimePlanned: string;
    departureTimeBaseTimetable: string;
    runningLate: boolean;
}

function normalizeDepartures(raw: RawDepartureItem[]): {
  departures: Array<{
    scheduled?: string;   // ISO if present
    dueMinutes?: number | null;
    raw?: any;            // original item for debugging
  }>;
  meta: { count: number };
} {
  const arr = Array.isArray(raw) ? raw : [];

  const coerceISO = (v: any) => {
    if (!v) return undefined;
    try {
      const d = new Date(v);
      return isNaN(+d) ? undefined : d.toISOString();
    } catch { return undefined; }
  };

  const diffMinutesFromNow = (v: any) => {
    if (!v) return null;
    const dt = new Date(v);
    const ts = dt.getTime();
    if (Number.isNaN(ts)) return null;
    return Math.round((ts - Date.now()) / 60000);
  };

  const departures = arr.map((item: RawDepartureItem) => {
    return {
      scheduled: coerceISO(item.departureTimePlanned),
      dueMinutes: diffMinutesFromNow(item.departureTimeBaseTimetable),
      raw: item
    };
  });

  return { departures, meta: { count: departures.length } };
}

async function fetchDepartures(direction: 'homeToBar' | 'barToHome') {
  const url = direction === 'homeToBar' ? API.homeToBar : API.barToHome;
  const res = await fetch(url, { headers: { 'accept': 'application/json' } });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Fetch failed (${res.status}): ${text?.slice(0, 200)}`);
  }
  const json = await res.json();
  console.log(json);
  return normalizeDepartures(json);
}

export function createServer() {
  const server = new McpServer({ name: 'bus-tracker-mcp', version: '1.0.0' });

  // Primary tool with an enum input
  server.registerTool(
    'bus_departures',
    {
      title: 'Get bus departures',
      description: 'Fetch departures for either home→bar or bar→home.',
      inputSchema: { direction: z.enum(['homeToBar', 'barToHome']) },
      outputSchema: {
        departures: z.array(z.object({
          scheduled: z.string().datetime().optional(),
          dueMinutes: z.number().nullable().optional(),
          raw: z.any().optional()
        })),
        meta: z.object({ count: z.number() })
      }
    },
    async ({ direction }) => {
      const data = await fetchDepartures(direction);
      // For models that support structured content, return both.
      return {
        content: [
          {
            type: 'text',
            text:
`Departures (${direction}) — ${data.meta.count} result(s)
` + data.departures.map(d =>
  [
    d.scheduled ? ` @ ${new Date(d.scheduled).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' })}` : '',
    d.dueMinutes != null ? ` (due in ${d.dueMinutes} min)` : ''
  ].join('')
).join('\n')
          }
        ],
        structuredContent: data
      };
    }
  );

  // Friendly aliases (no args needed in prompts)
  server.registerTool(
    'home_to_bar_departures',
    {
      title: 'Home to Bar departures',
      description: 'Convenience alias for direction=homeToBar',
      inputSchema: {},
      outputSchema: {}
    },
    async () => {
      const data = await fetchDepartures('homeToBar');
      return {
        content: [{ type: 'text', text: 'Home→Bar\n' + JSON.stringify(data, null, 2) }],
        structuredContent: data
      };
    }
  );

  server.registerTool(
    'bar_to_home_departures',
    {
      title: 'Bar to Home departures',
      description: 'Convenience alias for direction=barToHome',
      inputSchema: {},
      outputSchema: {}
    },
    async () => {
      const data = await fetchDepartures('barToHome');
      return {
        content: [{ type: 'text', text: 'Bar→Home\n' + JSON.stringify(data, null, 2) }],
        structuredContent: data
      };
    }
  );

  return server;
}
