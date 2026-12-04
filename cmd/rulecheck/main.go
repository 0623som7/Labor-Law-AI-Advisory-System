package main

import (
	"fmt"
	"os"
	"regexp"
	"strings"

	"laborlaw/internal/rules"
)

var articleStart = regexp.MustCompile(`^第[一二三四五六七八九十百]+条`)

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "用法：go run ./cmd/rulecheck <pdftotext 输出.txt>")
		os.Exit(2)
	}
	raw, err := os.ReadFile(os.Args[1])
	if err != nil {
		fmt.Fprintf(os.Stderr, "读不了 %s：%v\n", os.Args[1], err)
		os.Exit(1)
	}
	pages := strings.Split(string(raw), "\f")
	var clauses []rules.Clause
	for i, p := range pages {
		var cur strings.Builder
		flush := func() {
			if t := strings.TrimSpace(cur.String()); t != "" {
				clauses = append(clauses, rules.Clause{Page: i + 1, Text: t})
			}
			cur.Reset()
		}
		for _, line := range strings.Split(p, "\n") {
			t := strings.TrimSpace(line)
			if t == "" {
				continue
			}
			if articleStart.MatchString(t) {
				flush()
			}
			cur.WriteString(t)
		}
		flush()
	}
	social := false
	overtime := false
	deposit := true
	_ = deposit
	c := rules.Contract{
		TermStart: "2026-12-01", TermEnd: "2027-11-30",
		ProbationMonths: 3, SalaryMonthly: 6000, SalaryProbation: 3000,
		SocialInsurance: &social, HasOvertimePay: &overtime,
		Clauses: clauses,
	}
	for _, r := range rules.All() {
		frags := r.Check(c)
		fmt.Printf("%-24s %-28s hits=%d\n", r.ID, r.Title, len(frags))
		for _, f := range frags {
			ev := string([]rune(f.Evidence))
			if false {
				ev = string([]rune(ev)[:42]) + "…"
			}
			fmt.Printf("      p%d %s\n", f.Page, ev)
		}
	}
	fmt.Printf("规则合计：%d，条款 %d 条\n", len(rules.All()), len(clauses))
}
