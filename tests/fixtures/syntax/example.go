package garden

import "fmt"

const Size = 3

type Plant struct {
	Name string
}

type Grower interface {
	Grow()
}

type Name = string

func (p Plant) Grow() {
	fmt.Println(Sprout())
}

func Sprout() string {
	return "sprout"
}

func seed() {}
