if length(ARGS) != 2
  error("Expected arguments: <plot-input-json> <plot-result-json>")
end

using JSON
ENV["GKSwstype"] = "100"
using Plots

jobs = JSON.parsefile(ARGS[1])["cases"]
outcomes = []
for job in jobs
  paths = String[]
  errors = String[]
  for (index, variable) in enumerate(job["variables"])
    try
      reference = job["reference"]
      simulation = job["simulation"]
      figure = plot([row["time"] for row in reference], [row[variable] for row in reference];
        label = "Reference", color = "#1f77b4", linewidth = 2, xlabel = "Time", ylabel = variable, title = variable)
      plot!(figure, [row["time"] for row in simulation], [row[variable] for row in simulation];
        label = "DBSolve", color = "#d62728", linewidth = 2, linestyle = :dash)
      filename = "plot-$(lpad(index, 3, '0')).png"
      savefig(figure, joinpath(job["directory"], filename))
      push!(paths, filename)
    catch error
      push!(errors, "$variable: $(sprint(showerror, error))")
    end
  end
  push!(outcomes, Dict("caseId" => job["caseId"], "paths" => paths, "errors" => errors))
end
open(ARGS[2], "w") do io
  JSON.print(io, Dict("cases" => outcomes), 2)
  println(io)
end
