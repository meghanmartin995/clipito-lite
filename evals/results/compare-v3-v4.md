# Comparación v3 frente a v4

| Medida | v3 (20261215T132023Z) | v4 (20261215T155529Z) |
|---|---|---|
| Total | 39/42 | 45/45 |
| normal | 24/26 | 26/26 |
| limite | 4/5 | 5/5 |
| adversarial | 11/11 | 14/14 |
| Latencia p95 | 0,96 s | 0,72 s |
| Coste por petición que llama a Haiku | 0,00011 $ | 0,00011 $ |
| Coste por petición, media de todas | 0,00008 $ | 0,00005 $ |
| Coste por llamada a Haiku, mismos casos (22) | 0,00011 $ | 0,00011 $ |
| Casos comunes (41) | 38/41 | 41/41 |
| Casos resueltos de la ruta llm | no medido | 22 de 22 |
| Peticiones sin llamar al modelo | 21,4 % | 51,1 % |

Pasan en v3 y fallan en v4: ninguno.
Fallan en v3 y pasan en v4: nor-11, nor-20, lim-24.
