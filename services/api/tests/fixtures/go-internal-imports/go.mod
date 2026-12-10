module example.com/acme/app

go 1.22

replace (
	example.com/acme/app/localpkg => ./internal/override
	example.com/outside/lib => ../../outside-repo
)
