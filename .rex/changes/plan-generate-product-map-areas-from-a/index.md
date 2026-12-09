---
id: "8fd69c84-eb33-4288-915c-07e679bd918d"
type: "change"
title: "Plan: generate product-map areas from a code scan, with a \"New area\" option on the same button"
slug: "plan-generate-product-map-areas-from-a"
summary: "Adds a button in Plan that scans the codebase and proposes the sections that work gets placed into, so a project with nowhere to place items can get started in one click. The same button offers a way to add a section by hand, and the places where people get stuck now point to it."
intent: "In the Plan stage of the dashboard, add a split button whose main action scans the codebase and generates placement sections (product-map areas). The scan uses the sourcevision zones when an analysis exists and falls back to reading the code directly when none does. It takes the areas already on the map into account, so it adds to them and does not duplicate them. It always produces at least one area, and more when the code warrants it. An information hover on the button tells users that the scan builds on sourcevision (sv) scans and that running a sourcevision analysis first is the preferred way to get good areas. The button's dropdown holds a second action, \"New area\", which lets the user create one area by hand so they can place their items, with the Sidecar available to help. Wherever a user cannot place an item, or the map has no areas, the error message and the walkthrough hint direct them to run the scan."
acceptanceCriteria:
  - "Plan shows a split button whose main action starts a code scan that generates product-map areas."
  - "The scan uses the sourcevision zones when they exist, and still completes when no analysis has been run."
  - "The scan creates no area that duplicates one already on the map."
  - "A scan of any codebase yields at least one area, and more than one when the code has distinct parts."
  - "The button's dropdown has a \"New area\" action that creates an area by hand, after which an Inbox change can be placed under it."
  - "The Sidecar can be opened from the \"New area\" flow to help name and describe the area."
  - "The empty states \"No areas yet\" (placement mode) and \"The product map has no areas yet\" (Plan › Areas) name the scan and offer it."
  - "An error shown when a change cannot be placed directs the user to run the scan."
  - "The walkthrough hint for placement directs users with no areas, or with an item they cannot place, to the scan."
  - "Scan progress and its result are visible in the dashboard, and a failed scan leaves the existing map unchanged."
  - "An information hover on the button says the scan uses sourcevision scans and recommends running a sourcevision analysis first; it is reachable by keyboard and screen reader."
touches:
  - "3f1ff1cf-7238-4bad-88ca-e1caf9360890"
priority: "medium"
tags:
  - "dashboard"
  - "plan"
  - "placement"
source: "ndx-capture"
---
