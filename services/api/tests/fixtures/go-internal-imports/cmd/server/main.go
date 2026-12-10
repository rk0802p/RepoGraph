package main

import ( // grouped imports with comment
	"fmt"
	"net/http"
	"github.com/gin-gonic/gin"
	"https://example.com/with/double//slash"

	aliasPkg "example.com/acme/app/pkg"
	_ "example.com/acme/app/sideeffect"
	. "example.com/acme/app/localpkg"
	"example.com/outside/lib"
)

func main() {
	fmt.Println(http.StatusOK)
}
