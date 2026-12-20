# Did AITO M7 buyers save 20,000 yuan?

The advertised starting price fell by 20,000 yuan between presale and launch. To establish what a buyer saved, compare invoices for the same trim and options. A Weibo search phrase and a Zhihu question give you leads for interviews.

## Check the numbers

| Claim | Evidence | What to ask next |
|---|---|---|
| Starting price | Seres listed [309,800 yuan at presale](https://www.seres.cn/company-news/1523.html) and [289,800 yuan at launch](https://www.seres.cn/company-news/1530.html). | Could a buyer order the same entry trim at both prices? |
| Launch benefits | The launch announcement lists up to 32,000 yuan in benefits, including an options credit, a seat and a comfort package. | Which items appear as cash discounts on the invoice? Adding the full package to the price difference would overstate cash savings. |
| First-hour orders | Seres reported more than 5,800 firm orders (大定) in one hour. | How many came from existing reservations? How many buyers took delivery? |

## Cite the observation

[Weibo, December 16, 2026, rank 11](https://hotlens.ai/?brief=2026-12-16&board=weibo&story=36vp9v5oauo63#story) at 00:00:21 UTC. The phrase “问界新M7老车主悔买早了” suggests regret about buying early. HotLens corrected its English wording on December 17. The phrase alone cannot establish how many owners felt that way.

[Zhihu, December 17, 2026, rank 17](https://hotlens.ai/?brief=2026-12-17&board=zhihu&story=3sf1nift71hw8#story) at 00:00:21 UTC. The question asks what drove the reported first-hour orders. The manufacturer is the source for the figure. The question shows where the topic appeared in a ranking.

The two ranks come from different platforms and dates. They cannot establish a change in demand.

## Recheck before publication

From the repository root, run these commands with Python 3.10 or later. Each reads two public JSON records without credentials.

```sh
python3 examples/citation_check.py 2026-12-16/weibo/36vp9v5oauo63 11
python3 examples/citation_check.py 2026-12-17/zhihu/3sf1nift71hw8 17
```

For another story, copy the part after `/brief/` in its `story_json_url` and supply the rank in your draft. The [checker](citation_check.py) compares the complete entry with the dated edition, including any correction. A mismatch stops the check. Both records come from HotLens, so agreement establishes internal consistency only. Verify the event with independent reporting.
