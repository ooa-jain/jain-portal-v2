"use client";

import { useState } from "react";
import { Input, Select } from "@/components/ui/input";
import { CAMPUS_SEP, splitCampus } from "@/lib/constants";

const OTHER = "__other__";

/**
 * Campus in two steps: the city first, then (for a city with several
 * locations, like Bengaluru) the location, with "Other" to type one that is
 * not listed. The value stays one string, e.g. "Bengaluru – Jayanagar".
 */
export function CampusPicker({ value, options, onChange }: { value: string; options: string[]; onChange: (value: string) => void }) {
  const cities = [...new Set(options.map((o) => splitCampus(o).city))];
  const { city, location } = splitCampus(value);
  const locations = options.filter((o) => o.startsWith(city + CAMPUS_SEP)).map((o) => splitCampus(o).location).sort((a, b) => a.localeCompare(b));
  const listed = locations.includes(location);
  const [typing, setTyping] = useState(Boolean(location) && !listed);
  const showOther = typing || (Boolean(location) && !listed);

  const pickCity = (next: string) => {
    setTyping(false);
    if (!next) return onChange("");
    const hasLocations = options.some((o) => o.startsWith(next + CAMPUS_SEP));
    // A city with locations waits for the location; one without is the campus itself.
    onChange(hasLocations ? `${next}${CAMPUS_SEP}` : next);
  };

  return (
    <div className="flex flex-col gap-2">
      <Select aria-label="Campus city" value={cities.includes(city) ? city : ""} onChange={(e) => pickCity(e.target.value)}>
        <option value="">Select campus</option>
        {cities.map((c) => <option key={c} value={c}>{c}</option>)}
      </Select>
      {locations.length > 0 && (
        <Select
          aria-label={`${city} location`}
          value={showOther ? OTHER : location}
          onChange={(e) => {
            if (e.target.value === OTHER) {
              setTyping(true);
              onChange(`${city}${CAMPUS_SEP}`);
            } else {
              setTyping(false);
              onChange(e.target.value ? `${city}${CAMPUS_SEP}${e.target.value}` : `${city}${CAMPUS_SEP}`);
            }
          }}
        >
          <option value="">Select {city} location</option>
          {locations.map((l) => <option key={l} value={l}>{l}</option>)}
          <option value={OTHER}>Other (type it)</option>
        </Select>
      )}
      {locations.length > 0 && showOther && (
        <Input
          aria-label={`Other ${city} location`}
          placeholder={`Type the ${city} location`}
          maxLength={60}
          value={location}
          onChange={(e) => onChange(`${city}${CAMPUS_SEP}${e.target.value.replace(/^\s+/, "")}`)}
        />
      )}
    </div>
  );
}
