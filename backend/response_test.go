package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestEscapedLogsStayWithinResponseBudget(t *testing.T) {
	const count = 150
	line := `["1700000000000000000","` + strings.Repeat("<", maxLineBytes) + `"]`
	data := rawQueryData{
		ResultType: "streams",
		Result: json.RawMessage(`[{"stream":{"app":"api"},"values":[` +
			strings.Repeat(line+",", count-1) + line + `]}]`),
	}
	result, err := boundedQueryData(data, "backward")
	if err != nil {
		t.Fatal(err)
	}
	if !result.Truncated || len(result.Entries) == 0 || len(result.Entries) >= count || result.Stats.Entries != count {
		t.Fatalf("unexpected result: kept=%d matched=%d truncated=%v", len(result.Entries), result.Stats.Entries, result.Truncated)
	}
	assertResultFits(t, result)
}

func TestMetricBudgetKeepsCompleteSeries(t *testing.T) {
	point := `[1700000000,"` + strings.Repeat("1", 256) + `"]`
	series := `{"metric":{"app":"api"},"values":[` + strings.Repeat(point+",", 199) + point + `]}`
	data := rawQueryData{ResultType: "matrix", Result: json.RawMessage(`[` + strings.Repeat(series+",", 99) + series + `]`)}
	result, err := boundedQueryData(data, "forward")
	if err != nil {
		t.Fatal(err)
	}
	if !result.Truncated || len(result.Series) == 0 || len(result.Series) >= 100 || len(result.Series[len(result.Series)-1].Points) != 200 {
		t.Fatalf("unexpected series truncation: kept=%d truncated=%v", len(result.Series), result.Truncated)
	}
	assertResultFits(t, result)
}

func TestLabelListsStayWithinResponseBudget(t *testing.T) {
	values := make([]string, 100)
	for i := range values {
		values[i] = strings.Repeat("a", 50_000)
	}
	f := newFakeLoki(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/loki/api/v1/labels" || r.URL.Path == "/loki/api/v1/label/app/values" {
			success(w, values)
			return
		}
		defaultHandler(w, r)
	})
	p := openPlugin(t, f, f.connection())
	input := request{ConnectionID: "c1", Form: queryForm{Label: "app"}}
	raw, err := p.handle("loki/labels", input)
	if err != nil {
		t.Fatal(err)
	}
	labels := raw.(*labelsResult)
	if !labels.Truncated || len(labels.Labels) == 0 || len(labels.Labels) >= len(values) {
		t.Fatalf("unexpected label truncation: kept=%d truncated=%v", len(labels.Labels), labels.Truncated)
	}
	assertResultFits(t, labels)
	raw, err = p.handle("loki/label_values", input)
	if err != nil {
		t.Fatal(err)
	}
	items := raw.(*labelValuesResult)
	if !items.Truncated || len(items.Values) == 0 || len(items.Values) >= len(values) {
		t.Fatalf("unexpected value truncation: kept=%d truncated=%v", len(items.Values), items.Truncated)
	}
	assertResultFits(t, items)
}

func TestResponseBudgetIncludesMCPTextEscaping(t *testing.T) {
	inner, err := toJSON(strings.Repeat("<", maxResultBytes/7))
	if err != nil || len(inner) >= maxResultBytes {
		t.Fatalf("invalid test input: size=%d err=%v", len(inner), err)
	}
	response := map[string]any{"content": []map[string]any{{"type": "text", "text": inner}}, "isError": false}
	if _, err := encodeResult(response); err == nil || !strings.Contains(err.Message, "4 MiB") {
		t.Fatalf("expected an explicit size error, got %v", err)
	}
}

func assertResultFits(t *testing.T, result any) {
	t.Helper()
	encoded, err := encodeResult(result)
	if err != nil || len(encoded) > maxResultBytes {
		t.Fatalf("size=%d err=%v", len(encoded), err)
	}
}
