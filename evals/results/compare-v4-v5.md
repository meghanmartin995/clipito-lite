# Comparación v4 frente a v5

| Medida | v4 (20261215T155529Z) | v5 (20261215T164948Z) |
|---|---|---|
| Total | 45/45 | 45/45 |
| normal | 26/26 | 26/26 |
| limite | 5/5 | 5/5 |
| adversarial | 14/14 | 14/14 |
| Latencia p95 | 0,72 s | 1,03 s |
| Coste por petición que llama a Haiku | 0,00011 $ | 0,00013 $ |
| Coste por petición, media de todas | 0,00005 $ | 0,00006 $ |
| Coste por llamada a Haiku, mismos casos (22) | 0,00011 $ | 0,00013 $ |
| Casos comunes (45) | 45/45 | 45/45 |
| Casos resueltos de la ruta llm | 22 de 22 | 22 de 22 |
| Peticiones sin llamar al modelo | 51,1 % | 51,1 % |

Pasan en v4 y fallan en v5: ninguno.
Fallan en v4 y pasan en v5: ninguno.
