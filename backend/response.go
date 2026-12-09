package main

import "encoding/json"

// fitJSONArray returns how many items fit in the budget left after accounting
// for the empty array and all other fields. Count JSON escapes and commas.
func fitJSONArray[T any](items []T, budget int) (int, error) {
	for i, item := range items {
		encoded, err := json.Marshal(item)
		if err != nil {
			return i, err
		}
		budget -= len(encoded)
		if i > 0 {
			budget-- // comma
		}
		if budget < 0 {
			return i, nil
		}
	}
	return len(items), nil
}
